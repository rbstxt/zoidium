// Zoidium crash analysis (split from debug-crash.js).
// Stored session normalization, plugin usage summaries, crash candidate
// ranking and crash analysis. Loads after debug-journal.js and before
// debug-crash.js (see zoidium/runtime-config.js); debug-crash.js re-exports
// these helpers on the crash part.
(function installZoidiumDebugCrashAnalysis(global) {
  "use strict";

  var parts = global.__zoidiumDebugParts || (global.__zoidiumDebugParts = {});
  if (parts.crashAnalysis) return;
  var journal = parts.journal;
  if (!journal) {
    throw new Error("[Zoidium] debug-journal.js must load before debug-crash-analysis.js.");
  }
  var text = journal.text;
  var truncate = journal.truncate;
  var redact = journal.redact;
  var primitive = journal.primitive;
  var safeRecordDetails = journal.safeRecordDetails;
  var MAX_PERSISTED_EVENTS = journal.MAX_PERSISTED_EVENTS;
  var MAX_PERSISTED_EXCEPTIONS = journal.MAX_PERSISTED_EXCEPTIONS;
  var MAX_PERSISTED_SESSIONS = journal.MAX_PERSISTED_SESSIONS;

  function safePluginError(value) {
    if (!value || typeof value !== "object") return null;
    const result = {};
    for (const key of ["operation", "at", "name", "message", "stack", "code"]) {
      if (value[key] == null) continue;
      result[key] = primitive(value[key]);
    }
    return Object.keys(result).length > 0 ? result : null;
  }

  function safePlugin(value) {
    if (!value || typeof value !== "object") return null;
    const result = {
      id: redact(value.id),
      name: redact(value.name),
      version: redact(value.version),
      enabled: Boolean(value.enabled),
      phase: redact(value.phase),
      kind: value.kind == null ? null : redact(value.kind),
      visibility: value.visibility == null ? null : redact(value.visibility),
      hidden: Boolean(value.hidden),
      persistedEnabled: Boolean(value.persistedEnabled),
      featureCount: Number.isFinite(value.featureCount) ? value.featureCount : null,
    };
    const lastError = safePluginError(value.lastError);
    if (lastError) result.lastError = lastError;
    return result;
  }

  function safeProjectPlugin(value) {
    if (!value || typeof value !== "object") return null;
    const result = {
      id: redact(value.id),
      name: redact(value.name),
      version: redact(value.version),
      effects: Array.isArray(value.effects) ? value.effects.slice(0, 100).map((item) => redact(item)) : [],
      materials: Array.isArray(value.materials)
        ? value.materials.slice(0, 100).map((item) => redact(item))
        : [],
      objects: Array.isArray(value.objects) ? value.objects.slice(0, 100).map((item) => redact(item)) : [],
      sprites: Array.isArray(value.sprites) ? value.sprites.slice(0, 100).map((item) => redact(item)) : [],
      features: Array.isArray(value.features)
        ? value.features.slice(0, 100).map((item) => redact(item))
        : [],
    };
    return result;
  }

  function safeProjectUsage(value) {
    if (!value || typeof value !== "object") {
      return { totalInstances: 0, missingInstances: 0, items: [] };
    }
    const items = Array.isArray(value.items)
      ? value.items.slice(0, 200).map((item) => ({
          pluginId: redact(item?.pluginId),
          pluginName: redact(item?.pluginName),
          kind: redact(item?.kind),
          itemId: redact(item?.itemId),
          itemName: redact(item?.itemName),
          count: Number.isFinite(item?.count) ? item.count : 0,
          missingCount: Number.isFinite(item?.missingCount) ? item.missingCount : 0,
        }))
      : [];
    return {
      totalInstances: Number.isFinite(value.totalInstances)
        ? value.totalInstances
        : items.reduce((total, item) => total + item.count, 0),
      missingInstances: Number.isFinite(value.missingInstances)
        ? value.missingInstances
        : items.reduce((total, item) => total + item.missingCount, 0),
      items,
    };
  }

  function safeStoredEvent(value) {
    if (!value || typeof value !== "object") return null;
    const details = safeRecordDetails(value);
    return {
      ...details,
      at: redact(value.at),
      type: redact(value.type || "event"),
      phase: redact(value.phase || "unknown"),
    };
  }

  function safeStoredHealth(value) {
    const health = value && typeof value === "object" ? value : {};
    const longTasks = health.longTasks && typeof health.longTasks === "object"
      ? health.longTasks
      : {};
    const sample = health.lastSample && typeof health.lastSample === "object"
      ? {
          at: redact(health.lastSample.at),
          visibility: redact(health.lastSample.visibility),
          usedJsHeapBytes: Number.isFinite(health.lastSample.usedJsHeapBytes)
            ? health.lastSample.usedJsHeapBytes
            : null,
          totalJsHeapBytes: Number.isFinite(health.lastSample.totalJsHeapBytes)
            ? health.lastSample.totalJsHeapBytes
            : null,
          jsHeapLimitBytes: Number.isFinite(health.lastSample.jsHeapLimitBytes)
            ? health.lastSample.jsHeapLimitBytes
            : null,
          heapRatio: Number.isFinite(health.lastSample.heapRatio)
            ? health.lastSample.heapRatio
            : null,
        }
      : null;
    return {
      samples: Number.isFinite(health.samples) ? health.samples : 0,
      lastSample: sample,
      maxHeapUsed: Number.isFinite(health.maxHeapUsed) ? health.maxHeapUsed : null,
      maxHeapRatio: Number.isFinite(health.maxHeapRatio) ? health.maxHeapRatio : null,
      longTasks: {
        count: Number.isFinite(longTasks.count) ? longTasks.count : 0,
        totalDurationMs: Number.isFinite(longTasks.totalDurationMs)
          ? longTasks.totalDurationMs
          : 0,
        maxDurationMs: Number.isFinite(longTasks.maxDurationMs) ? longTasks.maxDurationMs : 0,
        lastAt: longTasks.lastAt ? redact(longTasks.lastAt) : null,
      },
      webglContextLosses: Number.isFinite(health.webglContextLosses)
        ? health.webglContextLosses
        : 0,
      webglContextRestores: Number.isFinite(health.webglContextRestores)
        ? health.webglContextRestores
        : 0,
    };
  }

  function safeStoredRuntime(value) {
    if (!value || typeof value !== "object") return null;
    return {
      mode: redact(value.mode),
      zoidiumVersion: redact(value.zoidiumVersion),
      cm3: {
        toolVersion: primitive(value.cm3?.toolVersion),
        coreVersion: primitive(value.cm3?.coreVersion),
      },
      policy: {
        account: redact(value.policy?.account),
        ads: redact(value.policy?.ads),
        community: redact(value.policy?.community),
      },
      origin: redact(value.origin),
    };
  }

  function safeStoredDiagnostics(value) {
    if (!value || typeof value !== "object") return null;
    const plugins = value.plugins && typeof value.plugins === "object" ? value.plugins : {};
    return {
      capturedAt: redact(value.capturedAt),
      reason: redact(value.reason),
      runtime: safeStoredRuntime(value.runtime),
      plugins: {
        enabled: Array.isArray(plugins.enabled)
          ? plugins.enabled.map(safePlugin).filter(Boolean).slice(0, 100)
          : [],
        installed: Array.isArray(plugins.installed)
          ? plugins.installed.map(safePlugin).filter(Boolean).slice(0, 100)
          : [],
        project: Array.isArray(plugins.project)
          ? plugins.project.map(safeProjectPlugin).filter(Boolean).slice(0, 100)
          : null,
      },
      projectUsage: safeProjectUsage(value.projectUsage),
    };
  }

  function safeStoredSession(value) {
    if (!value || typeof value !== "object") return null;
    return {
      id: redact(value.id),
      startedAt: redact(value.startedAt),
      lastSeenAt: redact(value.lastSeenAt),
      ...(value.endedAt ? { endedAt: redact(value.endedAt) } : {}),
      ...(value.recoveredAt ? { recoveredAt: redact(value.recoveredAt) } : {}),
      status: redact(value.status || "unknown"),
      exitReason: value.exitReason == null ? null : redact(value.exitReason),
      phase: redact(value.phase || "unknown"),
      health: safeStoredHealth(value.health),
      diagnostics: safeStoredDiagnostics(value.diagnostics),
      exceptions: Array.isArray(value.exceptions)
        ? value.exceptions
            .map(safeStoredEvent)
            .filter(Boolean)
            .slice(-MAX_PERSISTED_EXCEPTIONS)
        : [],
      events: Array.isArray(value.events)
        ? value.events.map(safeStoredEvent).filter(Boolean).slice(-MAX_PERSISTED_EVENTS)
        : [],
    };
  }

  function previousSessions() {
    return journal.getJournal().sessions
      .filter((session) => session !== journal.getSession())
      .map(safeStoredSession)
      .filter(Boolean)
      .slice(-(MAX_PERSISTED_SESSIONS - 1));
  }

  function exceptionEvents(session) {
    const retained = Array.isArray(session?.exceptions) && session.exceptions.length > 0
      ? session.exceptions
      : session?.events || [];
    return retained.filter(
      (event) => event.type === "exception" || (event.type === "console" && event.level === "error")
    );
  }

  function addPluginIdsFromText(target, value) {
    const source = text(value);
    const patterns = [
      /(?:^|[\\/])plugins[\\/]([a-z0-9][a-z0-9-]*)[\\/]/gi,
      /\bzoidium:([a-z0-9][a-z0-9-]*)\//gi,
    ];
    for (const pattern of patterns) {
      let match;
      while ((match = pattern.exec(source))) target.add(match[1]);
    }
  }

  function candidatePlugins(session) {
    const directIds = new Set();
    const activityIds = new Set();
    const sessionEvents = [
      ...(session?.events || []),
      ...(session?.exceptions || []),
    ];
    for (const event of sessionEvents) {
      const errorRelated =
        event.type === "exception" ||
        (event.type === "console" && event.level === "error") ||
        event.type === "script-error";
      if (event.pluginId) {
        (errorRelated ? directIds : activityIds).add(redact(event.pluginId));
      }
      if (errorRelated) {
        for (const key of ["source", "message", "stack", "script"]) {
          addPluginIdsFromText(directIds, event[key]);
        }
      }
    }

    const usage = session?.diagnostics?.projectUsage?.items || [];
    const usageByPlugin = new Map();
    for (const item of usage) {
      if (!item.pluginId || item.count <= 0) continue;
      let summary = usageByPlugin.get(item.pluginId);
      if (!summary) {
        summary = {
          id: item.pluginId,
          name: item.pluginName || item.pluginId,
          instanceCount: 0,
          topItems: [],
        };
        usageByPlugin.set(item.pluginId, summary);
      }
      summary.instanceCount += item.count;
      summary.topItems.push({
        kind: item.kind,
        id: item.itemId,
        name: item.itemName,
        count: item.count,
      });
    }

    for (const event of sessionEvents) {
      if (event.type !== "plugin-usage-progress" || !event.pluginId || event.count <= 0) continue;
      let summary = usageByPlugin.get(event.pluginId);
      if (!summary) {
        summary = {
          id: event.pluginId,
          name: event.pluginName || event.pluginId,
          instanceCount: 0,
          topItems: [],
        };
        usageByPlugin.set(event.pluginId, summary);
      }
      const existing = summary.topItems.find(
        (item) => item.kind === event.kind && item.id === event.itemId
      );
      if (existing) existing.count = Math.max(existing.count, event.count);
      else {
        summary.topItems.push({
          kind: event.kind,
          id: event.itemId,
          name: event.itemName || event.itemId,
          count: event.count,
        });
      }
      summary.instanceCount = Math.max(
        summary.instanceCount,
        summary.topItems.reduce((total, item) => total + item.count, 0)
      );
    }

    const ids = new Set([...directIds, ...usageByPlugin.keys(), ...activityIds]);
    return Array.from(ids, (id) => {
      const usageSummary = usageByPlugin.get(id);
      const directEvidence = directIds.has(id);
      const workloadEvidence = Boolean(usageSummary);
      return {
        id,
        name: usageSummary?.name || id,
        evidence: directEvidence
          ? "error-reference"
          : workloadEvidence
            ? "project-workload"
            : "recent-activity",
        confidence: directEvidence ? "high" : "low",
        instanceCount: usageSummary?.instanceCount || 0,
        topItems: (usageSummary?.topItems || [])
          .sort((left, right) => right.count - left.count)
          .slice(0, 5),
      };
    })
      .sort((left, right) =>
        Number(right.evidence === "error-reference") - Number(left.evidence === "error-reference") ||
        Number(right.evidence === "project-workload") - Number(left.evidence === "project-workload") ||
        right.instanceCount - left.instanceCount ||
        left.id.localeCompare(right.id)
      )
      .slice(0, 10);
  }

  function analyzeCrash(sessions) {
    const candidates = [...sessions, safeStoredSession(journal.getSession())].filter(Boolean).reverse();
    const assessed = candidates.find((session) =>
      session.status === "interrupted" || exceptionEvents(session).length > 0
    ) || candidates[0] || null;
    const errors = exceptionEvents(assessed);
    const lastError = errors.at(-1) || null;
    const health = assessed?.health || safeStoredHealth(null);
    const evidence = [];
    let category = "none";
    let confidence = "low";
    let summary = "No crash signal was found in the retained sessions.";

    if (lastError) {
      category = "uncaught-exception";
      confidence = "high";
      summary = `The session recorded an uncaught error: ${truncate(lastError.message || "Unknown error", 400)}`;
      evidence.push(`Error source: ${lastError.source || lastError.type || "unknown"}`);
    } else if ((health.webglContextLosses || 0) > 0) {
      category = "webgl-context-loss";
      confidence = "medium";
      summary = "The WebGL context was lost before the session ended.";
      evidence.push(`WebGL context losses: ${health.webglContextLosses}`);
    } else if ((health.maxHeapRatio || 0) >= 0.9) {
      category = "memory-pressure";
      confidence = "medium";
      summary = "JavaScript heap use reached at least 90% of the reported limit.";
      evidence.push(`Maximum JavaScript heap ratio: ${health.maxHeapRatio}`);
    } else if ((health.longTasks?.maxDurationMs || 0) >= 5000) {
      category = "main-thread-stall";
      confidence = "medium";
      summary = "The page recorded a main-thread task lasting at least five seconds.";
      evidence.push(`Longest task: ${health.longTasks.maxDurationMs} ms`);
    } else if (assessed?.status === "interrupted") {
      category = "unclean-session-end";
      confidence = "medium";
      summary = "The previous page session disappeared without a normal page shutdown event.";
      evidence.push(`Last recorded phase: ${assessed.phase}`);
      evidence.push(`Last heartbeat: ${assessed.lastSeenAt}`);
    }

    if ((health.maxHeapRatio || 0) > 0) {
      evidence.push(`Peak JavaScript heap ratio: ${health.maxHeapRatio}`);
    }
    if ((health.longTasks?.count || 0) > 0) {
      evidence.push(
        `Long tasks: ${health.longTasks.count}; longest: ${health.longTasks.maxDurationMs} ms`
      );
    }

    return {
      category,
      confidence,
      summary,
      assessedSessionId: assessed?.id || null,
      evidence,
      candidatePlugins: candidatePlugins(assessed),
      note:
        "A workload or recent-activity candidate is not proof of fault. It identifies plugin code or instances present near the failure.",
    };
  }

  parts.crashAnalysis = {
    safePlugin: safePlugin,
    safeProjectPlugin: safeProjectPlugin,
    safeProjectUsage: safeProjectUsage,
    safeStoredEvent: safeStoredEvent,
    safeStoredHealth: safeStoredHealth,
    safeStoredRuntime: safeStoredRuntime,
    safeStoredDiagnostics: safeStoredDiagnostics,
    safeStoredSession: safeStoredSession,
    previousSessions: previousSessions,
    exceptionEvents: exceptionEvents,
    candidatePlugins: candidatePlugins,
    analyzeCrash: analyzeCrash,
  };
  if (typeof module === "object" && module.exports) module.exports = parts.crashAnalysis;
})(typeof window !== "undefined" ? window : globalThis);
