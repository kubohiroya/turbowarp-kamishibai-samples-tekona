// Use the dedicated pose entry point rather than the training site's landing page.
export const POSE_TRAINER_PATH = '/teachable-machine-training/pose.html';
export const LEGACY_TRAINER_PATH = '/teachable-machine-training/';

export async function resolvePoseTrainerPath(origin, {timeoutMs = 6000, fetchPage = fetch} = {}) {
  const response = await fetchPage(new URL(POSE_TRAINER_PATH, origin), {
    method: 'HEAD', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
  });
  if (response.ok) return POSE_TRAINER_PATH;
  // The old deployment serves its pose trainer at the root. Do not fall back on
  // permission/server errors, or on an error after the deletion API is called.
  if (response.status === 404 || response.status === 410) return LEGACY_TRAINER_PATH;
  throw new Error('Pose trainer unavailable');
}
