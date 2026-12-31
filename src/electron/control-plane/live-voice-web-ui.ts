// Inline assets for the existing authenticated Control Plane dashboard.
export const liveVoiceHtml = `
<section class="card" aria-label="Live voice">
  <h2>Talk to CoWork OS</h2>
  <p class="muted small">Ask about open tasks or prepare a draft. AI-generated voice. Tap Talk again to send;
    tap Talk during a reply to interrupt. Voice cannot run work.</p>
  <div class="row">
    <label>Lifetime voice cap (USD) <input id="voiceCap" type="number" min="0" step="1" value="10"></label>
    <button class="btn" id="voiceEnable" disabled>Save cap &amp; enable</button>
    <button class="btn" id="voiceDisable" disabled>Disable voice</button>
    <button class="btn primary" id="voiceStart" disabled>Connect voice</button>
    <button class="btn" id="voiceTalk" disabled>Talk / interrupt</button>
    <button class="btn" id="voiceStop" disabled>Stop voice</button>
  </div>
  <p id="voiceStatus" role="status" aria-live="polite">Requires HTTPS, microphone permission, and your OpenAI API key configured on the host.</p>
  <p id="voiceBudget" class="muted small">Each turn needs a $6.144 worst-case reservation, not a charge. Unknown usage keeps its hold. Other API activity is outside this cap.</p>
  <pre id="voiceTranscript" style="white-space:pre-wrap"></pre>
  <div id="voiceDraftPanel" hidden>
    <h3>Proposed task — not created</h3><pre id="voiceDraftText" style="white-space:pre-wrap"></pre>
    <button class="btn" id="voiceReview">Review in task form</button>
    <p class="muted small">Review the workspace, title and prompt below. Only the existing Create button dispatches work under the host's permissions. That work has separate costs.</p>
  </div>
</section>`;

export const liveVoiceScript = `
      let voiceContext, voiceStream, voiceProcessor, voiceSource, voiceSilent;
      let voiceRecording = false, voiceReady = false, voiceBusy = false, voiceDraft;
      let voiceEpoch = 0, voiceSessionId = null, voiceStarting = false, voiceEarlyEvents = [];
      let voiceAcceptOutput = false, voiceNextTime = 0, voiceSources = [];
      let voiceChain = Promise.resolve(), voiceTimer;
      const voiceStatus = el('voiceStatus');
      function voiceButtons() {
        el('voiceStart').disabled = !connected || voiceBusy;
        el('voiceEnable').disabled = !connected || voiceBusy;
        el('voiceDisable').disabled = !connected || voiceBusy;
        el('voiceStop').disabled = !connected;
        el('voiceTalk').disabled = !connected || !voiceReady || voiceBusy;
      }
      function voiceSilence() {
        for (const source of voiceSources) { try { source.stop(); } catch {} }
        voiceSources = []; voiceNextTime = 0;
      }
      function voiceCleanup() {
        voiceEpoch++; voiceSessionId = null; voiceStarting = false; voiceEarlyEvents = [];
        voiceRecording = false; voiceReady = false; voiceAcceptOutput = false;
        clearTimeout(voiceTimer); voiceSilence();
        if (voiceProcessor) { voiceProcessor.onaudioprocess = null; voiceProcessor.disconnect(); }
        if (voiceSource) voiceSource.disconnect();
        if (voiceSilent) voiceSilent.disconnect();
        if (voiceStream) voiceStream.getTracks().forEach(t => t.stop());
        if (voiceContext) voiceContext.close().catch(() => {});
        voiceProcessor = voiceSource = voiceStream = voiceContext = voiceSilent = undefined;
        el('voiceTalk').textContent = 'Talk / interrupt'; voiceButtons();
      }
      function voiceFailure(error, epoch = voiceEpoch) {
        if (epoch !== voiceEpoch) return;
        const sessionId = voiceSessionId;
        voiceCleanup(); voiceStatus.textContent = error?.message || String(error);
        if (connected) request('voice.stop', sessionId ? { sessionId } : {}).catch(() => {});
      }
      function voiceBudgetDisplay(s) {
        el('voiceBudget').textContent = 'Accounted (including unresolved holds): $' + s.accountedUsd.toFixed(4) +
          ' / $' + s.capUsd.toFixed(2) + '. Available: $' + s.availableUsd.toFixed(4) +
          '. Required per-turn reserve: $' + s.reservationUsd.toFixed(4) + '. Other API activity is outside this cap.';
      }
      function onVoiceEvent(e) {
        if (voiceStarting && !voiceSessionId) {
          if (voiceEarlyEvents.length < 32) voiceEarlyEvents.push(e);
          return;
        }
        if (!voiceSessionId || e.sessionId !== voiceSessionId) return;
        if (e.type === 'ready') { voiceReady = true; voiceButtons(); voiceStatus.textContent = 'Ready — tap Talk'; }
        if (e.type === 'closed') { voiceCleanup(); voiceStatus.textContent = e.reason; }
        if (e.type === 'interrupted') voiceSilence();
        if (e.type === 'budget') voiceBudgetDisplay(e);
        if (e.type === 'transcript' && voiceAcceptOutput)
          el('voiceTranscript').textContent = (el('voiceTranscript').textContent + e.text).slice(-12000);
        if (e.type === 'draft') {
          voiceDraft = { ...e.draft, sessionId: e.sessionId }; el('voiceDraftPanel').hidden = false;
          el('voiceDraftText').textContent = e.draft.title + '\\n\\n' + e.draft.prompt;
        }
        if (e.type === 'audio' && voiceContext && voiceAcceptOutput && !voiceRecording) {
          try {
            const bytes = Uint8Array.from(atob(e.audio), c => c.charCodeAt(0));
            if (!bytes.length || bytes.length % 2) throw new Error('Invalid voice playback data');
            const view = new DataView(bytes.buffer);
            const buffer = voiceContext.createBuffer(1, bytes.length / 2, 24000);
            const channel = buffer.getChannelData(0);
            for (let i = 0; i < channel.length; i++) channel[i] = view.getInt16(i * 2, true) / 32768;
            if (voiceNextTime > voiceContext.currentTime + 30) throw new Error('Voice playback fell behind');
            const source = voiceContext.createBufferSource(); source.buffer = buffer; source.connect(voiceContext.destination);
            voiceNextTime = Math.max(voiceNextTime, voiceContext.currentTime + 0.02);
            source.start(voiceNextTime); voiceNextTime += buffer.duration; voiceSources.push(source);
            source.onended = () => { voiceSources = voiceSources.filter(s => s !== source); };
          } catch(e) { voiceFailure(e); }
        }
      }
      el('voiceEnable').onclick = async () => {
        try { voiceCleanup(); voiceDraft = undefined; el('voiceDraftPanel').hidden = true;
          voiceBudgetDisplay(await request('voice.configure', { capUsd: Number(el('voiceCap').value), enabled: true }));
          voiceStatus.textContent = 'Voice enabled. Changing the cap does not reset accounted usage or holds.'; }
        catch(e) { voiceFailure(e); }
      };
      el('voiceDisable').onclick = async () => {
        try { voiceCleanup(); const s = await request('voice.status', {});
          await request('voice.configure', { capUsd: s.capUsd, enabled: false }); voiceStatus.textContent = 'Voice disabled'; }
        catch(e) { voiceFailure(e); }
      };
      el('voiceStart').onclick = async () => {
        if (voiceBusy) return;
        voiceBusy = true; voiceButtons();
        let epoch = voiceEpoch;
        try {
          if (!connected || !window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
            throw new Error('Connect the dashboard over HTTPS before using the microphone');
          voiceCleanup(); epoch = voiceEpoch; voiceDraft = undefined; el('voiceDraftPanel').hidden = true;
          await request('voice.stop', {});
          if (epoch !== voiceEpoch) return;
          voiceContext = new (window.AudioContext || window.webkitAudioContext)(); await voiceContext.resume();
          if (epoch !== voiceEpoch) return;
          const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
          if (epoch !== voiceEpoch) { stream.getTracks().forEach(t => t.stop()); return; }
          voiceStream = stream;
          voiceSource = voiceContext.createMediaStreamSource(stream);
          voiceProcessor = voiceContext.createScriptProcessor(4096, 1, 1);
          voiceSilent = voiceContext.createGain(); voiceSilent.gain.value = 0;
          voiceSource.connect(voiceProcessor); voiceProcessor.connect(voiceSilent); voiceSilent.connect(voiceContext.destination);
          let pendingPackets = 0;
          voiceChain = Promise.resolve();
          voiceProcessor.onaudioprocess = e => {
            if (!voiceRecording || epoch !== voiceEpoch) return;
            const input = e.inputBuffer.getChannelData(0), ratio = e.inputBuffer.sampleRate / 24000;
            const pcm = new Uint8Array(Math.floor(input.length / ratio) * 2), view = new DataView(pcm.buffer);
            for (let i = 0; i < pcm.length / 2; i++) view.setInt16(i * 2, Math.max(-1, Math.min(1, input[Math.floor(i * ratio)])) * 32767, true);
            let raw = ''; for (const b of pcm) raw += String.fromCharCode(b);
            if (pendingPackets >= 8) { voiceFailure(new Error('Voice connection too slow'), epoch); return; }
            pendingPackets++;
            // WebSocket preserves packet order. Do not serialize every packet behind a round trip.
            const packet = request('voice.audio', { sessionId: voiceSessionId, audio: btoa(raw) })
              .catch(e => voiceFailure(e, epoch)).finally(() => { pendingPackets--; });
            voiceChain = Promise.all([voiceChain, packet]).then(() => {});
          };
          voiceStatus.textContent = 'Connecting voice…'; voiceStarting = true;
          const result = await request('voice.start', {});
          if (epoch !== voiceEpoch) return;
          if (typeof result.sessionId !== 'string') throw new Error('Voice session identity missing');
          voiceSessionId = result.sessionId; voiceStarting = false;
          const events = voiceEarlyEvents; voiceEarlyEvents = [];
          events.forEach(onVoiceEvent);
          if (epoch !== voiceEpoch) return;
          const status = await request('voice.status', {});
          if (epoch === voiceEpoch) voiceBudgetDisplay(status);
        } catch(e) { voiceFailure(e, epoch); }
        finally { voiceBusy = false; voiceButtons(); }
      };
      async function voiceSendTurn() {
        if (!voiceRecording) return;
        const epoch = voiceEpoch, sessionId = voiceSessionId, alreadyBusy = voiceBusy;
        voiceBusy = true; voiceButtons();
        try {
          voiceRecording = false; clearTimeout(voiceTimer); el('voiceTalk').textContent = 'Talk / interrupt';
          await voiceChain; if (!voiceReady || epoch !== voiceEpoch) return;
          voiceAcceptOutput = true;
          await request('voice.commit', { sessionId });
          if (epoch === voiceEpoch) voiceStatus.textContent = 'CoWork OS is replying — tap Talk to interrupt';
        } finally { if (!alreadyBusy) { voiceBusy = false; voiceButtons(); } }
      }
      el('voiceTalk').onclick = async () => {
        if (voiceBusy || !voiceReady) return;
        voiceBusy = true; voiceButtons();
        const epoch = voiceEpoch, sessionId = voiceSessionId;
        try {
          if (voiceRecording) await voiceSendTurn();
          else {
            voiceAcceptOutput = false; voiceSilence();
            await request('voice.interrupt', { sessionId });
            if (epoch !== voiceEpoch) return;
            await request('voice.begin', { sessionId });
            if (epoch !== voiceEpoch) return;
            el('voiceTranscript').textContent = ''; voiceRecording = true;
            el('voiceTalk').textContent = 'Send voice turn'; voiceStatus.textContent = 'Listening… tap again to send (25 seconds maximum)';
            voiceTimer = setTimeout(() => voiceSendTurn().catch(e => voiceFailure(e, epoch)), 25000);
          }
        } catch(e) { voiceFailure(e, epoch); }
        finally { voiceBusy = false; voiceButtons(); }
      };
      el('voiceStop').onclick = () => {
        const sessionId = voiceSessionId;
        voiceCleanup(); voiceDraft = undefined; el('voiceDraftPanel').hidden = true;
        if (connected) request('voice.stop', sessionId ? { sessionId } : {}).catch(() => {});
        voiceStatus.textContent = 'Voice stopped';
      };
      el('voiceReview').onclick = async () => {
        const draft = voiceDraft;
        if (!draft) return;
        el('voiceReview').disabled = true;
        try {
          const result = await request('voice.draft.review', { sessionId: draft.sessionId, id: draft.id });
          if (voiceDraft !== draft) return;
          el('taskTitle').value = result.draft.title; el('taskPrompt').value = result.draft.prompt;
          voiceDraft = undefined; el('voiceDraftPanel').hidden = true; el('taskTitle').focus();
          voiceStatus.textContent = 'Draft copied for review. No task created. Choose a workspace and review before Create.';
        } catch(e) { if (voiceDraft === draft) voiceStatus.textContent = e.message; }
        finally { el('voiceReview').disabled = false; }
      };
      function voicePageHidden() {
        const sessionId = voiceSessionId;
        voiceCleanup();
        if (connected) request('voice.stop', sessionId ? { sessionId } : {}).catch(() => {});
      }
      document.addEventListener('visibilitychange', () => { if (document.hidden) voicePageHidden(); });
      window.addEventListener('pagehide', voicePageHidden);
      voiceButtons();
`;
