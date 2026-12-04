require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { readTopicMessages } = require('./hcs-read');
const { publishToHCS } = require('./hcs-publish');
const { toSequenceNumber } = require('./plumber-load-registry');
const { createRegistryView } = require('./plumber-registry');
const { startHeartbeat } = require('./heartbeat');
const { assemblePipeline } = require('./plumber-assemble');
const { mintPipelineNft } = require('./mint-pipeline-nft');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readState(stateFile) {
  try {
    if (!fs.existsSync(stateFile)) {
      return {
        initializedAt: null,
        lastRegistrySequence: 0,
        lastTaskSequence: 0,
        processedTaskIds: [],
        completionCounts: {},
        mintedPipelineIds: []
      };
    }

    const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    return {
      initializedAt: parsed.initializedAt || null,
      lastRegistrySequence: Number(parsed.lastRegistrySequence || 0),
      lastTaskSequence: Number(parsed.lastTaskSequence || 0),
      processedTaskIds: Array.isArray(parsed.processedTaskIds) ? parsed.processedTaskIds : [],
      completionCounts: parsed.completionCounts && typeof parsed.completionCounts === 'object' ? parsed.completionCounts : {},
      mintedPipelineIds: Array.isArray(parsed.mintedPipelineIds) ? parsed.mintedPipelineIds : []
    };
  } catch (_) {
    return {
      initializedAt: null,
      lastRegistrySequence: 0,
      lastTaskSequence: 0,
      processedTaskIds: [],
      completionCounts: {},
      mintedPipelineIds: []
    };
  }
}

function writeState(stateFile, state) {
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

function getTaskId(msg) {
  return msg && msg.message && msg.message.payload ? msg.message.payload.taskId : null;
}

function isTaskBundle(msg) {
  return msg && msg.message && msg.message.messageType === 'TASK_BUNDLE';
}

function isPipelineComplete(msg) {
  return msg && msg.message && msg.message.messageType === 'PIPELINE_COMPLETE';
}

function getTaskBundleValidationError(msg) {
  const payload = msg && msg.message ? msg.message.payload || {} : {};
  const requiredOutputType = String(payload.requiredOutputType || '').trim();
  if (!requiredOutputType) {
    return 'TASK_BUNDLE missing payload.requiredOutputType';
  }
  return null;
}

function buildPipelineFailedFromTaskId(taskId, reason) {
  return {
    ucpVersion: '1.0',
    messageType: 'PIPELINE_FAILED',
    senderId: 'plumber-01',
    timestamp: new Date().toISOString(),
    payload: {
      taskId,
      reason: String(reason || 'Pipeline assembly failed')
    }
  };
}

async function handlePipelineComplete(msg, state) {
  const payload = msg && msg.message ? msg.message.payload || {} : {};
  const pipelineId = payload.pipelineId;
  if (!pipelineId) {
    return;
  }

  // With an escrow deployed, reputation is minted by the settlement agent, per pipeline template, after verified settlement.
  // The original per-pipelineId count here can never exceed 1 (see docs/AUDIT_NOTE.md, finding 5).
  if (process.env.PIPE_ESCROW_ADDRESS && String(process.env.PIPE_ESCROW_ADDRESS).trim()) {
    return;
  }

  const threshold = Number(process.env.PLUMBER_NFT_MINT_THRESHOLD || 10);
  const current = Number(state.completionCounts[pipelineId] || 0) + 1;
  state.completionCounts[pipelineId] = current;

  console.log(`[PLUMBER] Pipeline completion recorded: ${pipelineId} => ${current}`);

  const mintedSet = new Set(state.mintedPipelineIds);
  if (current >= threshold && !mintedSet.has(pipelineId)) {
    try {
      const serial = await mintPipelineNft(pipelineId, {
        pipelineId,
        completionCount: current,
        mintedBy: 'plumber-01',
        mintedAt: new Date().toISOString()
      });
      mintedSet.add(pipelineId);
      state.mintedPipelineIds = Array.from(mintedSet).slice(-2000);
      console.log(`[PLUMBER] Minted pipeline NFT for ${pipelineId} serial=${serial}`);
    } catch (err) {
      console.error(`[PLUMBER] NFT mint failed for ${pipelineId}: ${err.message}`);
    }
  }
}


async function bootstrapTaskCursor(state) {
  const taskTopic = process.env.HCS_TASK_TOPIC;
  const processBacklog = String(process.env.PLUMBER_PROCESS_BACKLOG || 'false').toLowerCase() === 'true';
  if (processBacklog) {
    return;
  }

  const latest = await readTopicMessages(taskTopic, { limit: 50 });
  if (latest.length > 0) {
    const maxSeq = latest.reduce((max, msg) => Math.max(max, toSequenceNumber(msg)), 0);
    state.lastTaskSequence = Math.max(state.lastTaskSequence, maxSeq);
  }
}

async function syncRegistry(registry, state) {
  const added = await registry.sync();
  state.lastRegistrySequence = Math.max(state.lastRegistrySequence, registry.lastSequence);
  if (added > 0) {
    console.log(`[PLUMBER] Registry sync: +${added} events (total ${registry.eventCount}, mode=${registry.mode})`);
  }
}

// Attaches the lifecycle evidence for the agents that were actually selected, so the plan can be audited later.
function attachLifecycleSnapshot(message, view) {
  if (!message || message.messageType !== 'PIPELINE_BLUEPRINT') return;
  const payload = message.payload;
  payload.lifecycle = {
    mode: view.mode,
    evaluatedAt: new Date().toISOString(),
    registrySequence: view.registrySequence,
    agents: (payload.stages || []).map((stage) => {
      const s = view.states.get(stage.agentId);
      return {
        agentId: stage.agentId,
        status: s ? s.status : 'LEGACY_UNTRACKED',
        lastHeartbeatSequence: s ? s.lastHeartbeatSequence : null
      };
    })
  };
}

async function processTasks(registry, state, limit) {
  const taskTopic = process.env.HCS_TASK_TOPIC;
  const messages = await readTopicMessages(taskTopic, { limit });
  const asc = [...messages].sort((a, b) => toSequenceNumber(a) - toSequenceNumber(b));
  const processedSet = new Set(state.processedTaskIds);

  for (const msg of asc) {
    const seq = toSequenceNumber(msg);
    if (seq <= state.lastTaskSequence) {
      continue;
    }

    if (!isTaskBundle(msg)) {
      if (isPipelineComplete(msg)) {
        await handlePipelineComplete(msg, state);
      }
      state.lastTaskSequence = Math.max(state.lastTaskSequence, seq);
      continue;
    }

    const taskId = getTaskId(msg);
    if (!taskId) {
      state.lastTaskSequence = Math.max(state.lastTaskSequence, seq);
      continue;
    }
    if (processedSet.has(taskId)) {
      state.lastTaskSequence = Math.max(state.lastTaskSequence, seq);
      continue;
    }

    const validationError = getTaskBundleValidationError(msg);
    if (validationError) {
      console.error(`[PLUMBER] Skipping malformed TASK_BUNDLE ${taskId}: ${validationError}`);
      try {
        await publishToHCS(taskTopic, buildPipelineFailedFromTaskId(taskId, validationError));
      } catch (publishErr) {
        console.error(`[PLUMBER] Failed to publish PIPELINE_FAILED for ${taskId}: ${publishErr.message}`);
      }

      processedSet.add(taskId);
      state.processedTaskIds = Array.from(processedSet).slice(-2000);
      state.lastTaskSequence = Math.max(state.lastTaskSequence, seq);
      continue;
    }

    console.log(`[PLUMBER] Processing TASK_BUNDLE ${taskId}`);
    try {
      const startedAtMs = Date.now();
      const view = await registry.eligible(startedAtMs);
      view.registrySequence = registry.lastSequence;
      for (const ex of view.excluded) {
        console.log(`[PLUMBER] Excluded ${ex.agentId}: ${ex.status} (${ex.reasons.join('; ')})`);
      }
      const result = await assemblePipeline(view.manifests, msg.message);
      attachLifecycleSnapshot(result.message, view);
      await publishToHCS(taskTopic, result.message);

      const planner = result.planner || {};
      const elapsedMs = Date.now() - startedAtMs;
      const plannerMode = planner.mode || 'unknown';
      const plannerModel = planner.model || 'n/a';
      console.log(`[PLUMBER] Planner mode=${plannerMode} model=${plannerModel} assemblyMs=${elapsedMs}`);
      if (result.warning) {
        console.warn(`[PLUMBER] Planner warning: ${result.warning}`);
      }

      if (result.ok) {
        console.log(`[PLUMBER] Published PIPELINE_BLUEPRINT for task ${taskId}`);
      } else {
        console.log(`[PLUMBER] Published PIPELINE_FAILED for task ${taskId}`);
      }
    } catch (err) {
      console.error(`[PLUMBER] Failed TASK_BUNDLE ${taskId}: ${err.message}`);
      try {
        await publishToHCS(taskTopic, buildPipelineFailedFromTaskId(taskId, err.message));
      } catch (publishErr) {
        console.error(`[PLUMBER] Failed to publish PIPELINE_FAILED for ${taskId}: ${publishErr.message}`);
      }
    }

    processedSet.add(taskId);
    state.processedTaskIds = Array.from(processedSet).slice(-2000);
    state.lastTaskSequence = Math.max(state.lastTaskSequence, seq);
  }
}

async function startPlumberLoop(custom = {}) {
  const registryTopic = process.env.HCS_REGISTRY_TOPIC;
  const taskTopic = process.env.HCS_TASK_TOPIC;
  if (!registryTopic || !taskTopic) {
    throw new Error('HCS_REGISTRY_TOPIC and HCS_TASK_TOPIC must be set in .env');
  }

  const pollIntervalMs = Number(process.env.PLUMBER_POLL_INTERVAL_MS || 5000);
  const reconnectDelayMs = Number(process.env.PLUMBER_RECONNECT_DELAY_MS || 15000);
  const readLimit = Number(process.env.PLUMBER_READ_LIMIT || 100);
  const stateFile = custom.stateFile || path.join(process.cwd(), '.state', 'plumber-state.json');

  const registry = createRegistryView({ topicId: registryTopic });
  const state = readState(stateFile);

  await syncRegistry(registry, state);

  if (!state.initializedAt) {
    await bootstrapTaskCursor(state);
    state.initializedAt = new Date().toISOString();
  }

  writeState(stateFile, state);
  const boot = await registry.eligible();
  console.log(`[PLUMBER] Bootstrapped ${boot.manifests.size} schedulable agents from ${registry.eventCount} registry events (mode=${registry.mode})`);
  startHeartbeat({ agentId: 'plumber-01' });

  console.log('[PLUMBER] Running plumber loop');
  console.log(`[PLUMBER] Registry topic: ${registryTopic}`);
  console.log(`[PLUMBER] Task topic: ${taskTopic}`);

  while (true) {
    try {
      await syncRegistry(registry, state);
      await processTasks(registry, state, readLimit);
      writeState(stateFile, state);
      await sleep(pollIntervalMs);
    } catch (err) {
      console.error(`[PLUMBER] Error: ${err.message}`);
      console.error(`[PLUMBER] Reconnecting in ${reconnectDelayMs}ms`);
      await sleep(reconnectDelayMs);
    }
  }
}

if (require.main === module) {
  startPlumberLoop().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = {
  startPlumberLoop
};
