export function formatTimeAgo(isoDate, nowMs = Date.now()) {
  if (!isoDate) return 'just now';
  const thenMs = new Date(isoDate).getTime();
  if (Number.isNaN(thenMs)) return 'just now';

  const diffSec = Math.max(0, Math.floor((nowMs - thenMs) / 1000));
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;

  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;

  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;

  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export function isMeaningfulSnapshot(snapshot) {
  if (!snapshot) return false;
  const step = snapshot.workflow?.step || 1;
  const widgetCount = snapshot.document?.widgets?.length || 0;
  const dirtyCount = snapshot.unsaved?.dirtyWidgetIds?.length || 0;
  const pendingCount = snapshot.unsaved?.pendingActions?.length || 0;
  const hasCalc = snapshot.tempCalc?.result != null;
  const version = snapshot.version || 0;
  return (
    version > 0 ||
    step > 1 ||
    widgetCount > 0 ||
    dirtyCount > 0 ||
    pendingCount > 0 ||
    hasCalc
  );
}

export function countUnsavedChanges(snapshot) {
  if (!snapshot) return 0;
  const dirty = snapshot.unsaved?.dirtyWidgetIds?.length || 0;
  const pending = snapshot.unsaved?.pendingActions?.length || 0;
  return dirty + pending;
}

export function buildResumeOffer(snapshot, source, currentDeviceId, nowMs = Date.now()) {
  if (!snapshot) return null;
  const docName = snapshot.document?.title || 'Untitled Dashboard';
  const deviceName = snapshot.deviceName || 'another device';
  const step = snapshot.workflow?.step || 1;
  const unsavedCount = countUnsavedChanges(snapshot);
  const timeAgo = formatTimeAgo(snapshot.updatedAt, nowMs);
  const pendingActions = snapshot.unsaved?.pendingActions || [];

  return {
    source,
    isCrossDevice: Boolean(snapshot.deviceId && snapshot.deviceId !== currentDeviceId),
    docId: snapshot.docId,
    docName,
    deviceName,
    step,
    unsavedCount,
    timeAgo,
    pendingActions,
    updatedAt: snapshot.updatedAt,
    route: snapshot.ui?.route || `/editor/${snapshot.docId}`,
    snapshot,
  };
}

export function formatResumeMessage(offer) {
  if (!offer) return '';
  const changeWord = offer.unsavedCount === 1 ? 'unsaved change' : 'unsaved changes';
  return `You were editing '${offer.docName}' on ${offer.deviceName} at step ${offer.step} with ${offer.unsavedCount} ${changeWord}, ${offer.timeAgo}.`;
}

/**
 * Compares the latest server snapshot and the local IndexedDB snapshot for a document
 * and decides which one (if any) should be offered in the Resume banner.
 */
export function evaluateResumeCandidate({
  localSnapshot,
  serverSnapshot,
  currentDeviceId,
  nowMs = Date.now(),
}) {
  const localValid = isMeaningfulSnapshot(localSnapshot);
  const serverValid = isMeaningfulSnapshot(serverSnapshot);

  if (!localValid && !serverValid) {
    return null;
  }

  if (serverValid && !localValid) {
    return buildResumeOffer(serverSnapshot, 'server', currentDeviceId, nowMs);
  }

  if (localValid && !serverValid) {
    return buildResumeOffer(localSnapshot, 'local', currentDeviceId, nowMs);
  }

  // Both exist: prefer server if server is a newer version or newer timestamp from another device
  const localVer = localSnapshot.version || 0;
  const serverVer = serverSnapshot.version || 0;
  const localTime = new Date(localSnapshot.updatedAt || 0).getTime();
  const serverTime = new Date(serverSnapshot.updatedAt || 0).getTime();

  const serverIsFromOtherDevice =
    Boolean(serverSnapshot.deviceId) && serverSnapshot.deviceId !== currentDeviceId;

  if (serverVer > localVer && (localSnapshot.unsaved?.dirtyWidgetIds?.length || 0) === 0) {
    return buildResumeOffer(serverSnapshot, 'server', currentDeviceId, nowMs);
  }

  if (serverIsFromOtherDevice && serverTime > localTime) {
    return buildResumeOffer(serverSnapshot, 'server', currentDeviceId, nowMs);
  }

  return buildResumeOffer(localSnapshot, 'local', currentDeviceId, nowMs);
}

/**
 * Picks the most recently updated resume offer across multiple dashboards.
 */
export function pickBestResumeOffer(offers) {
  const valid = (offers || []).filter(Boolean);
  if (valid.length === 0) return null;

  // Prefer cross-device server offers if timestamps are close, otherwise newest updatedAt
  return valid.sort((a, b) => {
    const tA = new Date(a.updatedAt || 0).getTime();
    const tB = new Date(b.updatedAt || 0).getTime();
    return tB - tA;
  })[0];
}
