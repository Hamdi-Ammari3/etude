import { deleteBunnyVideo } from "../../../../lib/bunny";
import { deleteObject } from "../../../../lib/bunnyStorage";
import { destroyCloudinaryImage } from "../../../../lib/cloudinaryServer";
import { adminDb, requireTeacher, jsonError, FieldValue } from "../../../../lib/videoServer";
import { TITLE_MIN, TITLE_MAX, TRIMESTRES, DEFAULT_THUMBNAIL_PUBLIC_ID } from "../../../../lib/videoConfig";
import { ALL_GRADES, GRADES_WITH_SPECIALIZATION, SPECIALIZATIONS } from "../../../../lib/liveGrades";
import { getSubjectsForGrade } from "../../../../lib/liveSubjects";
import { cleanTitle, normalizeText, buildSearchKeywords } from "../../../../lib/videoText";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PATCH  /api/videos/{id}   { title, gradeId?, specializationId?, subjectId?, trimestre? }
 *                                       → teacher edits their own video / PDF (fields left out keep their value)
 * DELETE /api/videos/{id}              → teacher deletes their own video
 *
 * Only the owning teacher can do either. Firestore rules block all client
 * writes to `videos`, so this route (Admin SDK) is the only way in.
 */

async function loadOwnedVideo(request, params) {
  const teacher = await requireTeacher(request);
  const { id } = await params;
  if (!id || typeof id !== "string" || id.length > 64) throw jsonError("Vidéo introuvable.", 404);

  const ref = adminDb().collection("videos").doc(id);
  const snap = await ref.get();
  if (!snap.exists || snap.data().teacherId !== teacher.uid || snap.data().status === "deleted") {
    throw jsonError("Vidéo introuvable.", 404);
  }
  return { teacher, id, ref, video: snap.data() };
}
export async function PATCH(request, ctx) {
  let owned;
  try {
    owned = await loadOwnedVideo(request, ctx.params);
  } catch (res) {
    return res instanceof Response ? res : jsonError("Erreur d'authentification.", 401);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonError("Requête invalide.");
  }

  const { ref, video } = owned;
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);

  const title = cleanTitle(has("title") ? body.title : video.title).slice(0, TITLE_MAX);
  if (title.length < TITLE_MIN) {
    return jsonError(`Le titre doit contenir au moins ${TITLE_MIN} caractères.`);
  }

  // Level, subject and specialization: names always rebuilt from the ids (never trusted from the browser).
  const grade = ALL_GRADES.find((g) => g.id === (has("gradeId") ? body.gradeId : video.gradeId));
  if (!grade) return jsonError("Choisissez un niveau.");

  const subject = getSubjectsForGrade(grade.id).find((s) => s.id === (has("subjectId") ? body.subjectId : video.subjectId));
  if (!subject) return jsonError("Cette matière n'existe pas pour ce niveau.");

  let specialization = null;
  if (GRADES_WITH_SPECIALIZATION.has(grade.id)) {
    const specId = has("specializationId") ? body.specializationId : video.specializationId;
    specialization = SPECIALIZATIONS.find((s) => s.id === specId) || null;
    if (!specialization) return jsonError("Choisissez une spécialité pour ce niveau.");
  }

  const trimestre = Number(has("trimestre") ? body.trimestre : video.trimestre);
  if (!TRIMESTRES.some((t) => t.id === trimestre)) return jsonError("Choisissez le trimestre.");

  const document = {
    title,
    gradeId: grade.id,
    gradeName: grade.name,
    specializationId: specialization?.id || null,
    specializationName: specialization?.name || null,
    subjectId: subject.id,
    subjectName: subject.name,
    subjectEmoji: subject.emoji || "📚",
    trimestre,
  };

  const changed = Object.keys(document).some((k) => (video[k] ?? null) !== document[k]);
  if (!changed) return Response.json({ id: owned.id, title, document });

  await ref.update({
    ...document,
    titleLower: normalizeText(title),
    searchKeywords: buildSearchKeywords(title, subject.name, video.teacherName, grade.name, video.pdfCategoryLabel),
    ...(title !== video.title ? { previousTitle: video.title || null, titleEditedAt: FieldValue.serverTimestamp() } : {}),
    teacherEditedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  return Response.json({ id: owned.id, title, document });
}

export async function DELETE(request, ctx) {
  let owned;
  try {
    owned = await loadOwnedVideo(request, ctx.params);
  } catch (res) {
    return res instanceof Response ? res : jsonError("Erreur d'authentification.", 401);
  }

  const { ref, video } = owned;
  // Soft delete: the doc stays (views, earnings and payouts reference it),
  // but it disappears everywhere — the catalog only lists "published".
  await ref.update({
    status: "deleted",
    statusBeforeDelete: video.status || null,
    deletedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  // Free the storage (best effort — the video is already hidden either way).
  const [bunnyOk, thumbOk] = await Promise.all([
    video.type === "pdf" && video.storageKey
      ? deleteObject(video.storageKey)
      : video.bunnyVideoId
      ? deleteBunnyVideo(video.bunnyVideoId).then(
          () => true,
          (err) => {
            console.warn("Bunny delete failed", video.bunnyVideoId, err.details || err);
            return false;
          }
        )
      : true,
    // Never delete the shared default thumbnail (used by every video).
    video.thumbnailPublicId && video.thumbnailPublicId !== DEFAULT_THUMBNAIL_PUBLIC_ID
      ? destroyCloudinaryImage(video.thumbnailPublicId)
      : true,
  ]);
  await ref.update({ bunnyDeleted: bunnyOk, thumbnailDeleted: thumbOk }).catch(() => {});

  return Response.json({ id: owned.id, deleted: true });
}