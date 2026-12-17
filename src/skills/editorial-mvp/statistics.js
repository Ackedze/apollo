'use strict';

// Observes authored workflow state; never sends document contents or model responses.
function createEditorialMvpStatistics(post) {
  let active = null, sequence = 0;
  const branch = { 'ux-writer': 'ux', 'task-passport': 'tp', 'text-reviewer': 'tr' };
  function emit(phase, status) {
    post({ version: 1, skill: active.skill, run: active.run, phase, status, screens: active.screens });
  }
  return function observe(previous, current) {
    if (active) {
      const before = previous[branch[active.skill]], after = current[branch[active.skill]];
      if (current.skill !== active.skill || !after.busy) {
        let status = 'interrupted';
        if (current.skill === active.skill) {
          if (active.skill === 'ux-writer') {
            const responses = after.responses.filter(Boolean);
            const usable = responses.filter(row => row.result && !row.result.formatError && row.result.status !== 'unreadable');
            status = !usable.length ? 'failed' : 'completed';
            if (usable.length && (after.error || after.failed.length || after.skipped.length || after.notSent.length ||
                responses.some(row => row.truncated || !row.result || row.result.formatError || !['complete', 'clean'].includes(row.result.status || 'complete')))) status = 'partial';
            if (before.stopRequested && (!responses.length || after.notSent.length)) status = 'cancelled';
          } else if (active.skill === 'task-passport') {
            const fresh = after.result && after.result !== active.result;
            status = !fresh ? 'failed' : 'partial';
            if (fresh && after.result.answer === 'complete' && !after.failure && after.draft?.ops.every(op => op.status === 'complete')) status = 'completed';
            if (after.runId !== before.runId) status = 'cancelled';
          } else {
            status = !after.review ? 'failed' : 'partial';
            if (after.review && after.review.verdict !== 'stopped' && after.review.coverage.label === 'complete') status = 'completed';
            if (before.stopRequested && after.review?.coverage.label !== 'complete') status = 'cancelled';
          }
        }
        try { emit('finished', status); } finally { active = null; }
      }
    }
    const skill = current.skill, key = branch[skill], before = previous[key], after = current[key];
    const starts = key && (skill === 'text-reviewer' ? after.busy === 'texts' && before.busy !== 'texts' : !before.busy && after.busy);
    if (!active && starts) {
      const selected = skill === 'text-reviewer' ? null : after.selected;
      active = { skill, run: ++sequence, screens: selected ? selected.length : null, result: after.result };
      emit('started', null);
    }
  };
}

function createEditorialMvpTracking(skill, telemetry, readPlatform = () => null) {
  let active = null, lastRun = 0, closed = false;
  return {
    accept(message) {
      if (closed || !message || typeof message !== 'object' || Array.isArray(message) ||
          Object.keys(message).sort().join(',') !== 'phase,run,screens,skill,status,version' ||
          message.version !== 1 || message.skill !== skill ||
          !['ux-writer', 'task-passport', 'text-reviewer'].includes(skill) ||
          !Number.isSafeInteger(message.run) || message.run <= 0 ||
          !(message.screens === null || Number.isSafeInteger(message.screens) && message.screens >= 0 && message.screens <= 1000000)) return;
      if (message.phase === 'started' && message.status === null && !active && message.run > lastRun) {
        lastRun = message.run;
        try {
          const activity = telemetry?.begin(skill === 'ux-writer' ? 'ux-writer-v2' : skill, skill === 'ux-writer' ? 'check' : 'create', { platform: readPlatform() });
          if (activity) active = { activity, run: message.run, screens: message.screens };
        } catch (_) {}
      } else if (message.phase === 'finished' && active && message.run === active.run && message.screens === active.screens &&
          ['completed', 'partial', 'failed', 'cancelled', 'interrupted'].includes(message.status)) {
        const { activity, screens } = active;
        active = null;
        try { activity.finish(message.status, screens === null ? {} : { screens }); } catch (_) {}
      }
    },
    close() {
      closed = true;
      const activity = active?.activity;
      active = null;
      try { activity?.finish('interrupted'); } catch (_) {}
    },
  };
}

module.exports = { createEditorialMvpStatistics, createEditorialMvpTracking };
