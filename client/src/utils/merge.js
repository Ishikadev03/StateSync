function isPlainObject(val) {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

export function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    return a.every((item, idx) => deepEqual(item, b[idx]));
  }

  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
  }

  return false;
}

const MERGEABLE_WIDGET_FIELDS = ['title', 'type', 'config', 'position'];

function widgetFieldsChanged(a, b) {
  return MERGEABLE_WIDGET_FIELDS.some((field) => !deepEqual(a?.[field], b?.[field]));
}

function mergeScalar(baseVal, localVal, serverVal) {
  const localChanged = !deepEqual(localVal, baseVal);
  const serverChanged = !deepEqual(serverVal, baseVal);
  if (localChanged && !serverChanged) return localVal;
  if (!localChanged && serverChanged) return serverVal;
  return localVal;
}

/**
 * Pure per-widget three-way merge comparing base, local, and server snapshots.
 *
 * Rules per widget:
 * - Changed on only one side -> take that side automatically.
 * - Changed on both sides in different fields -> merge both field changes automatically.
 * - Changed on both sides in the same field (with differing values) -> flag as a conflict.
 * - Added or removed on one side (without conflicting modification on the other) -> apply it.
 */
export function mergeSnapshots({ base, local, server }) {
  const baseWidgets = base?.document?.widgets || [];
  const localWidgets = local?.document?.widgets || [];
  const serverWidgets = server?.document?.widgets || [];

  const baseMap = new Map(baseWidgets.map((w) => [w.id, w]));
  const localMap = new Map(localWidgets.map((w) => [w.id, w]));
  const serverMap = new Map(serverWidgets.map((w) => [w.id, w]));

  // Collect union of widget IDs preserving local order first, then server-only additions
  const orderedIds = [];
  const seen = new Set();
  for (const list of [localWidgets, serverWidgets, baseWidgets]) {
    for (const w of list) {
      if (!seen.has(w.id)) {
        seen.add(w.id);
        orderedIds.push(w.id);
      }
    }
  }

  const mergedWidgets = [];
  const conflicts = [];
  let autoMergedCount = 0;
  const nowIso = new Date().toISOString();

  for (const id of orderedIds) {
    const b = baseMap.get(id) || null;
    const l = localMap.get(id) || null;
    const s = serverMap.get(id) || null;

    // Added on local only
    if (!b && l && !s) {
      mergedWidgets.push({ ...l });
      autoMergedCount += 1;
      continue;
    }

    // Added on server only
    if (!b && !l && s) {
      mergedWidgets.push({ ...s });
      autoMergedCount += 1;
      continue;
    }

    // Removed on both sides
    if (b && !l && !s) {
      autoMergedCount += 1;
      continue;
    }

    // Removed on local, present on server
    if (b && !l && s) {
      if (!widgetFieldsChanged(b, s)) {
        // Unchanged on server -> apply local removal
        autoMergedCount += 1;
        continue;
      }
      // Modified on server while deleted locally -> conflict
      conflicts.push({
        widgetId: id,
        kind: 'delete-modify',
        conflictingFields: ['deleted'],
        base: b,
        mine: null,
        theirs: s,
        partialWidget: s,
      });
      mergedWidgets.push({ ...s });
      continue;
    }

    // Removed on server, present on local
    if (b && l && !s) {
      if (!widgetFieldsChanged(b, l)) {
        // Unchanged locally -> apply server removal
        autoMergedCount += 1;
        continue;
      }
      // Modified locally while deleted on server -> conflict
      conflicts.push({
        widgetId: id,
        kind: 'delete-modify',
        conflictingFields: ['deleted'],
        base: b,
        mine: l,
        theirs: null,
        partialWidget: l,
      });
      mergedWidgets.push({ ...l });
      continue;
    }

    // Present in both local and server (either existed in base, or added on both sides)
    if (l && s) {
      if (!b) {
        // Added on both sides with same id
        const diffFields = MERGEABLE_WIDGET_FIELDS.filter(
          (f) => !deepEqual(l[f], s[f])
        );
        if (diffFields.length === 0) {
          mergedWidgets.push({ ...l });
        } else {
          conflicts.push({
            widgetId: id,
            kind: 'both-added',
            conflictingFields: diffFields,
            base: null,
            mine: l,
            theirs: s,
            partialWidget: { ...l },
          });
          mergedWidgets.push({ ...l });
        }
        continue;
      }

      const conflictingFields = [];
      const mergedWidget = {
        ...b,
        id,
        widgetVersion: Math.max(l.widgetVersion || 1, s.widgetVersion || 1),
        updatedAt: nowIso,
      };
      let hadOneSidedChange = false;

      for (const field of MERGEABLE_WIDGET_FIELDS) {
        const localChanged = !deepEqual(l[field], b[field]);
        const serverChanged = !deepEqual(s[field], b[field]);

        if (localChanged && !serverChanged) {
          mergedWidget[field] = l[field];
          hadOneSidedChange = true;
        } else if (!localChanged && serverChanged) {
          mergedWidget[field] = s[field];
          hadOneSidedChange = true;
        } else if (localChanged && serverChanged) {
          if (deepEqual(l[field], s[field])) {
            mergedWidget[field] = l[field];
          } else {
            conflictingFields.push(field);
            mergedWidget[field] = l[field];
          }
        } else {
          mergedWidget[field] = b[field];
        }
      }

      if (hadOneSidedChange && conflictingFields.length === 0) {
        mergedWidget.widgetVersion += 1;
        autoMergedCount += 1;
      }

      if (conflictingFields.length > 0) {
        conflicts.push({
          widgetId: id,
          kind: 'field',
          conflictingFields,
          base: b,
          mine: l,
          theirs: s,
          partialWidget: mergedWidget,
        });
      }

      mergedWidgets.push(mergedWidget);
    }
  }

  // Sort by position and normalize indices
  const normalizedWidgets = mergedWidgets
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    .map((w, idx) => ({ ...w, position: idx }));

  const mergedTitle = mergeScalar(
    base?.document?.title,
    local?.document?.title,
    server?.document?.title
  );
  const mergedTemplate = mergeScalar(
    base?.document?.template,
    local?.document?.template,
    server?.document?.template
  );
  const mergedWorkflow = mergeScalar(base?.workflow, local?.workflow, server?.workflow);
  const mergedTempCalc = mergeScalar(base?.tempCalc, local?.tempCalc, server?.tempCalc);

  const validIds = new Set(normalizedWidgets.map((w) => w.id));
  const mergedDirty = Array.from(
    new Set([
      ...(local?.unsaved?.dirtyWidgetIds || []),
      ...(server?.unsaved?.dirtyWidgetIds || []),
    ])
  ).filter((id) => validIds.has(id));

  const mergedSnapshot = {
    ...local,
    version: server?.version ?? local?.version ?? 0,
    updatedAt: nowIso,
    workflow: mergedWorkflow || local?.workflow,
    ui: {
      ...local?.ui,
      selectedWidgetId: validIds.has(local?.ui?.selectedWidgetId)
        ? local.ui.selectedWidgetId
        : normalizedWidgets[0]?.id || null,
    },
    document: {
      title: mergedTitle ?? local?.document?.title ?? 'Untitled Dashboard',
      template: mergedTemplate ?? local?.document?.template ?? 'blank',
      widgets: normalizedWidgets,
    },
    unsaved: {
      dirtyWidgetIds: mergedDirty,
      pendingActions:
        local?.unsaved?.pendingActions?.length
          ? local.unsaved.pendingActions
          : server?.unsaved?.pendingActions || [],
    },
    tempCalc: mergedTempCalc || local?.tempCalc,
  };

  return {
    mergedSnapshot,
    conflicts,
    hasConflicts: conflicts.length > 0,
    autoMergedCount,
  };
}

/**
 * Applies user choices ('mine' | 'theirs' | 'both') for each conflicting widget
 * and produces a final snapshot ready to push with baseVersion = serverVersion.
 */
export function applyConflictResolutions({
  mergedSnapshot,
  conflicts,
  resolutions,
  serverVersion,
}) {
  const nowIso = new Date().toISOString();
  const conflictMap = new Map(conflicts.map((c) => [c.widgetId, c]));
  const handledConflictIds = new Set();
  const resultWidgets = [];

  const pushResolvedForConflict = (conflict) => {
    const choice = resolutions[conflict.widgetId] || 'mine';
    const nextWidgetVer =
      Math.max(conflict.mine?.widgetVersion || 1, conflict.theirs?.widgetVersion || 1) + 1;

    if (choice === 'mine') {
      if (conflict.mine) {
        resultWidgets.push({
          ...conflict.mine,
          widgetVersion: nextWidgetVer,
          updatedAt: nowIso,
        });
      }
      // If mine === null (deleted locally and kept mine), omit widget cleanly
      return;
    }

    if (choice === 'theirs') {
      if (conflict.theirs) {
        resultWidgets.push({
          ...conflict.theirs,
          widgetVersion: nextWidgetVer,
          updatedAt: nowIso,
        });
      }
      // If theirs === null (deleted on server and kept theirs), omit widget cleanly
      return;
    }

    if (choice === 'both') {
      if (conflict.mine) {
        resultWidgets.push({
          ...conflict.mine,
          widgetVersion: nextWidgetVer,
          updatedAt: nowIso,
        });
      }
      if (conflict.theirs) {
        const dupId = `${conflict.theirs.id}_copy_${Date.now().toString(36).slice(-4)}`;
        resultWidgets.push({
          ...conflict.theirs,
          id: dupId,
          title: `${conflict.theirs.title} (copy)`,
          widgetVersion: 1,
          updatedAt: nowIso,
        });
      }
    }
  };

  for (const widget of mergedSnapshot.document.widgets) {
    const conflict = conflictMap.get(widget.id);
    if (!conflict) {
      resultWidgets.push(widget);
      continue;
    }
    handledConflictIds.add(widget.id);
    pushResolvedForConflict(conflict);
  }

  // Defensive pass: handle any conflict whose widget wasn't present in mergedSnapshot.document.widgets
  for (const conflict of conflicts) {
    if (!handledConflictIds.has(conflict.widgetId)) {
      pushResolvedForConflict(conflict);
    }
  }

  const normalized = resultWidgets.map((w, idx) => ({ ...w, position: idx }));
  const validIds = new Set(normalized.map((w) => w.id));

  return {
    ...mergedSnapshot,
    version: serverVersion ?? mergedSnapshot.version,
    updatedAt: nowIso,
    ui: {
      ...mergedSnapshot.ui,
      selectedWidgetId: validIds.has(mergedSnapshot.ui?.selectedWidgetId)
        ? mergedSnapshot.ui.selectedWidgetId
        : normalized[0]?.id || null,
    },
    document: {
      ...mergedSnapshot.document,
      widgets: normalized,
    },
    unsaved: {
      ...mergedSnapshot.unsaved,
      dirtyWidgetIds: (mergedSnapshot.unsaved?.dirtyWidgetIds || []).filter((id) =>
        validIds.has(id)
      ),
    },
    tempCalc: mergedSnapshot.tempCalc
      ? {
          ...mergedSnapshot.tempCalc,
          inputs: (mergedSnapshot.tempCalc.inputs || []).filter((id) => validIds.has(id)),
        }
      : mergedSnapshot.tempCalc,
  };
}
