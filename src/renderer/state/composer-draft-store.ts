import { sameDraftCheckout } from "../../shared/draft-checkout";
import {
  buildComposerDraftKey,
  COMPOSER_DRAFT_DEFAULT_TTL_MS,
  composerDraftMatchesOwner,
  createEmptyComposerDraft,
  isNewLocalMainDraft,
  normalizeComposerDraft,
  normalizeDraftConnectorsOff,
  type ComposerDraft,
  type ComposerDraftAttachmentPutRequest,
  type ComposerDraftAttachmentReleaseRequest,
  type ComposerDraftClearRequest,
  type ComposerDraftGetRequest,
  type ComposerDraftKeyInput,
  type ComposerDraftPatch,
  type DraftAttachmentRef,
} from "../../shared/composer-drafts";
import { mergeConnectorsOff } from "../../shared/connectors-off";
import { sameDraftModel, sameDraftProgram } from "../../shared/draft-model";

export interface ComposerDraftTransport {
  get?: (request: ComposerDraftGetRequest) => Promise<ComposerDraft | null>;
  upsert?: (draft: ComposerDraft) => Promise<{ accepted: boolean; draft: ComposerDraft | null }>;
  clear?: (request: ComposerDraftClearRequest) => Promise<{
    cleared: boolean;
    releasedAttachments: number;
  }>;
  putAttachment?: (request: ComposerDraftAttachmentPutRequest) => Promise<unknown>;
  releaseAttachment?: (request: ComposerDraftAttachmentReleaseRequest) => Promise<unknown>;
}

export type ComposerDraftListener = (draft: ComposerDraft | null) => void;

export interface ComposerDraftStoreOptions {
  debounceMs?: number;
  transport?: ComposerDraftTransport;
  now?: () => number;
}

export class ComposerDraftStore {
  private readonly drafts = new Map<string, ComposerDraft>();
  private readonly listeners = new Map<string, Set<ComposerDraftListener>>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly loadGenerations = new Map<string, number>();
  private readonly newTaskReads = new Map<string, Promise<ComposerDraft | null>>();
  private readonly restoredNewTasks = new Set<string>();
  private readonly newTaskEdits = new Map<
    string,
    {
      patch: ComposerDraftPatch;
      connectorStates: Map<string, boolean>;
    }
  >();
  private readonly dirtyRevisions = new Map<string, number>();
  private readonly writeChains = new Map<string, Promise<void>>();
  private readonly clearChains = new Map<string, Promise<boolean>>();
  private readonly keptSwaps = new Set<string>();
  private readonly debounceMs: number;
  private readonly transport: ComposerDraftTransport;
  private readonly now: () => number;

  constructor(options: ComposerDraftStoreOptions = {}) {
    this.debounceMs = Math.max(0, Math.floor(options.debounceMs ?? 200));
    this.transport = options.transport ?? {};
    this.now = options.now ?? Date.now;
  }

  get(key: string): ComposerDraft | null {
    return this.drafts.get(key) ?? null;
  }

  /** Install a confirmed host mutation unless the composer was edited while it was saving. */
  acceptHostDraft(draft: ComposerDraft, previous: ComposerDraft | null): boolean {
    const key = draft.draftKey;
    if (this.get(key) !== previous || this.dirtyRevisions.has(key)) return false;
    const normalized = normalizeComposerDraft(draft);
    if (!normalized) throw new Error("Invalid saved composer draft.");
    this.drafts.set(key, normalized);
    this.emit(key, normalized);
    return true;
  }

  subscribe(key: string, listener: ComposerDraftListener): () => void {
    const listeners = this.listeners.get(key) ?? new Set<ComposerDraftListener>();
    listeners.add(listener);
    this.listeners.set(key, listeners);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) this.listeners.delete(key);
    };
  }

  async load(input: ComposerDraftKeyInput): Promise<ComposerDraft | null> {
    const key = buildComposerDraftKey(input);
    try {
      if (isLaunchDraft(input)) {
        this.restoredNewTasks.delete(key);
        return await this.readForSubmission(input);
      }
      return await this.restore(input, key);
    } catch {
      // Background restoration is best effort. Creation retries through the strict read.
      return this.get(key);
    }
  }

  async readForSubmission(input: ComposerDraftKeyInput): Promise<ComposerDraft | null> {
    const key = buildComposerDraftKey(input);
    if (!isLaunchDraft(input) || !this.transport.get || this.restoredNewTasks.has(key)) {
      return this.get(key);
    }
    let read = this.newTaskReads.get(key);
    if (!read) {
      read = this.restore(input, key);
      this.newTaskReads.set(key, read);
    }
    try {
      await read;
      return this.get(key);
    } finally {
      if (this.newTaskReads.get(key) === read) this.newTaskReads.delete(key);
    }
  }

  private async restore(input: ComposerDraftKeyInput, key: string): Promise<ComposerDraft | null> {
    const generation = (this.loadGenerations.get(key) ?? 0) + 1;
    this.loadGenerations.set(key, generation);
    const request = toOwnerRequest(input, key);
    const loaded = this.transport.get ? await this.transport.get(request) : null;
    if (this.loadGenerations.get(key) !== generation) return this.get(key);
    const normalized = normalizeComposerDraft(loaded);
    if (loaded && (!normalized || !composerDraftMatchesOwner(normalized, request))) {
      throw new Error("Could not restore the draft for this workspace.");
    }
    if (normalized) {
      const current = this.drafts.get(key);
      // A persisted revision never authorizes replacing a local edit that has
      // not been acknowledged by an accepted upsert yet. This remains true
      // when a second load starts after the edit itself.
      if (this.dirtyRevisions.has(key) && current) {
        this.rebase(current, normalized);
        this.schedulePersist(key);
      } else if (!current || current.revision <= normalized.revision) {
        this.drafts.set(key, normalized);
        this.emit(key, normalized);
      }
    } else if (
      !this.drafts.has(key) ||
      // Another window brought it back or discarded it.
      (input.surface === "kept" && !this.dirtyRevisions.has(key))
    ) {
      this.drafts.delete(key);
      this.emit(key, null);
    }
    if (isLaunchDraft(input)) this.restoredNewTasks.add(key);
    return this.get(key);
  }

  private rebase(current: ComposerDraft, stored: ComposerDraft): void {
    const edits = this.newTaskEdits.get(current.draftKey);
    let merged = current;
    if (edits) {
      const excluded = new Set(stored.connectorsOff);
      for (const [id, off] of edits.connectorStates) {
        if (off) excluded.add(id);
        else excluded.delete(id);
      }
      const connectorsOff = normalizeDraftConnectorsOff([...excluded]);
      if (!connectorsOff) {
        this.restoredNewTasks.delete(current.draftKey);
        throw new Error("Too many excluded connectors in this draft.");
      }
      merged = { ...stored, ...edits.patch, connectorsOff };
    }
    const next = {
      ...merged,
      revision: Math.max(current.revision, stored.revision + 1),
      updatedAt: Math.max(current.updatedAt, stored.updatedAt),
    };
    this.drafts.set(current.draftKey, next);
    this.dirtyRevisions.set(current.draftKey, next.revision);
    this.emit(current.draftKey, next);
  }

  ensure(input: ComposerDraftKeyInput): ComposerDraft {
    const key = buildComposerDraftKey(input);
    const existing = this.drafts.get(key);
    if (existing) return existing;
    const created = createEmptyComposerDraft(input, this.now());
    this.drafts.set(key, created);
    this.emit(key, created);
    return created;
  }

  update(input: ComposerDraftKeyInput, patch: ComposerDraftPatch): ComposerDraft {
    const current = this.ensure(input);
    const { connectorsOff, ...otherFields } = patch;
    const next: ComposerDraft = {
      ...current,
      ...otherFields,
      revision: current.revision + 1,
      updatedAt: this.now(),
      // A slot that is filled again holds a new message, which gets its own 30 days.
      ...(input.surface === "kept"
        ? { expiresAt: this.now() + COMPOSER_DRAFT_DEFAULT_TTL_MS }
        : {}),
    };
    if (isLaunchDraft(input)) {
      const edits = this.newTaskEdits.get(current.draftKey) ?? {
        patch: {},
        connectorStates: new Map<string, boolean>(),
      };
      if ("connectorsOff" in patch) {
        const ids = normalizeDraftConnectorsOff(connectorsOff ?? []);
        if (!ids) throw new Error("Invalid excluded connectors in this draft.");
        const after = new Set(ids);
        const before = new Set(current.connectorsOff);
        for (const id of after) if (!before.has(id)) edits.connectorStates.set(id, true);
        for (const id of before) if (!after.has(id)) edits.connectorStates.set(id, false);
        next.connectorsOff = ids;
      }
      if (this.restoredNewTasks.has(current.draftKey) && Object.keys(otherFields).length) {
        // A second window can save a new route while this one is typing. Once loaded, keep
        // each window's visible message and launch choices together on a revision conflict.
        // A first restore still needs the untouched fields from storage.
        Object.assign(edits.patch, {
          text: next.text,
          mentions: next.mentions,
          attachments: next.attachments,
          quotedAssistantMessage: next.quotedAssistantMessage,
          model: next.model,
          program: next.program,
          checkout: next.checkout,
        });
      } else {
        Object.assign(edits.patch, otherFields);
      }
      this.newTaskEdits.set(current.draftKey, edits);
    }
    this.drafts.set(next.draftKey, next);
    this.dirtyRevisions.set(next.draftKey, next.revision);
    this.emit(next.draftKey, next);
    this.schedulePersist(next.draftKey);
    return next;
  }

  setDraft(draft: ComposerDraft, persist = false): ComposerDraft {
    const normalized = normalizeComposerDraft(draft);
    if (!normalized) throw new Error("Invalid composer draft.");
    const current = this.drafts.get(normalized.draftKey);
    if (current && current.revision > normalized.revision) return current;
    this.drafts.set(normalized.draftKey, normalized);
    this.emit(normalized.draftKey, normalized);
    if (persist) {
      this.dirtyRevisions.set(normalized.draftKey, normalized.revision);
      this.schedulePersist(normalized.draftKey);
    }
    return normalized;
  }

  async flush(key: string): Promise<void> {
    const timer = this.timers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(key);
    }

    const pendingClear = this.clearChains.get(key);
    if (pendingClear) {
      await pendingClear.catch(() => false);
      if (this.drafts.has(key)) await this.flush(key);
      return;
    }

    const draft = this.drafts.get(key);
    if (!draft || !this.transport.upsert || !this.dirtyRevisions.has(key)) return;
    const write = this.writeChains.get(key) ?? Promise.resolve();
    const nextWrite = write
      .catch(() => undefined)
      .then(async () => {
        // A fast keystroke or toggle must not overwrite exclusions still loading from disk.
        const owner = ownerOfDraft(draft);
        if (isLaunchDraft(owner)) await this.readForSubmission(owner);
        const current = this.drafts.get(key);
        if (!current || !this.dirtyRevisions.has(key)) return;
        // A queued flush writes the latest edit, not the revision that queued
        // it. Acknowledge that exact revision so a second navigation/unmount
        // flush cannot rebase an unchanged, already-persisted submission.
        const revision = current.revision;
        const result = await this.transport.upsert?.(current);
        const latest = this.drafts.get(key);
        // Rebase only onto a known authoritative revision. A rejection without one
        // (expired row, invalid draft) waits for the next edit instead of looping.
        if (
          result &&
          !result.accepted &&
          result.draft &&
          latest &&
          (latest.revision === revision || isLaunchDraft(owner))
        ) {
          this.rebase(latest, result.draft);
        } else if (result?.accepted && latest?.revision === revision) {
          this.dirtyRevisions.delete(key);
          this.newTaskEdits.delete(key);
        }
        if (this.drafts.get(key)?.revision !== revision) {
          this.schedulePersist(key);
        }
      });
    this.writeChains.set(key, nextWrite);
    try {
      await nextWrite;
    } catch {
      // Keep the in-memory draft after a transient IPC/database failure. A
      // later edit, visibility change, or unmount will retry the newest
      // revision rather than dropping user input.
    } finally {
      if (this.writeChains.get(key) === nextWrite) this.writeChains.delete(key);
    }
  }

  async clearAfterAccepted(
    input: ComposerDraftKeyInput,
    submittedRevision: number,
  ): Promise<boolean> {
    const key = buildComposerDraftKey(input);
    return this.clearAfterAcceptedAtKey(input, key, submittedRevision);
  }

  async clearAfterAcceptedDraft(
    submittedDraft: ComposerDraft,
    submittedRevision: number,
  ): Promise<boolean> {
    const input = ownerOfDraft(submittedDraft);
    const key = buildComposerDraftKey(input);
    if (key !== submittedDraft.draftKey) return false;
    return this.clearAfterAcceptedAtKey(input, key, submittedRevision, submittedDraft);
  }

  private async clearAfterAcceptedAtKey(
    input: ComposerDraftKeyInput,
    key: string,
    submittedRevision: number,
    submittedDraft?: ComposerDraft,
  ): Promise<boolean> {
    const pendingClear = this.clearChains.get(key);
    if (pendingClear) {
      await pendingClear.catch(() => false);
      return this.clearAfterAcceptedAtKey(input, key, submittedRevision, submittedDraft);
    }

    const current = this.drafts.get(key);
    if (!current) return false;
    const submitted =
      current.revision === submittedRevision
        ? current
        : submittedDraft?.revision === submittedRevision
          ? submittedDraft
          : null;
    if (!submitted) return false;
    // Automatic patches (attachment status, mention cleanup) can land between
    // the send and this clear. They carry the accepted prompt forward, so they
    // are not newer user input; only what differs from the submission is kept.
    if (current.revision !== submittedRevision && this.keepUnsentRemainder(key, submitted)) {
      return false;
    }
    const clearRevision = current.revision;
    const timer = this.timers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(key);
    }

    const pendingWrite = this.writeChains.get(key);
    const clear = this.finishAcceptedClear(input, key, clearRevision, submitted, pendingWrite);
    this.clearChains.set(key, clear);
    try {
      return await clear;
    } finally {
      if (this.clearChains.get(key) === clear) this.clearChains.delete(key);
    }
  }

  private async finishAcceptedClear(
    input: ComposerDraftKeyInput,
    key: string,
    clearRevision: number,
    submitted: ComposerDraft,
    pendingWrite?: Promise<void>,
  ): Promise<boolean> {
    // Any load that started before acceptance must not be allowed to restore
    // the just-accepted revision after the durable clear completes.
    this.loadGenerations.set(key, (this.loadGenerations.get(key) ?? 0) + 1);

    // A blur/unmount flush may already be writing this revision. Wait for it
    // before deleting the persisted row; otherwise that older upsert can
    // finish after the delete and resurrect the accepted draft.
    if (pendingWrite) await pendingWrite.catch(() => undefined);
    if (
      this.drafts.get(key)?.revision !== clearRevision &&
      this.keepUnsentRemainder(key, submitted)
    ) {
      return false;
    }

    if (this.transport.clear) {
      // The persisted row may hold any revision up to the local one, all of
      // which only carry the accepted prompt.
      await this.transport.clear({
        draftKey: key,
        scope: input.scope,
        workspaceId: input.workspaceId,
        surface: input.surface ?? "main",
        taskId: input.taskId ?? null,
        ...(input.remoteDeviceId ? { remoteDeviceId: input.remoteDeviceId } : {}),
        revision: Math.max(clearRevision, this.drafts.get(key)?.revision ?? 0),
      });
      // A draft can be accepted before its debounce timer has reached the
      // database, so "nothing to delete" still discards the accepted local
      // revision. A newer edit made during the round-trip keeps only what the
      // user added after the send.
    }
    if (
      this.drafts.get(key)?.revision !== clearRevision &&
      this.keepUnsentRemainder(key, submitted)
    ) {
      return false;
    }
    this.drafts.delete(key);
    this.dirtyRevisions.delete(key);
    this.newTaskEdits.delete(key);
    this.restoredNewTasks.delete(key);
    this.newTaskReads.delete(key);
    this.emit(key, null);
    return true;
  }

  /**
   * Replace the local draft with whatever was added after `submitted` was
   * sent. Returns false when nothing remains, so the caller discards it.
   */
  private keepUnsentRemainder(key: string, submitted: ComposerDraft): boolean {
    const latest = this.drafts.get(key);
    if (!latest) return false;
    const textChanged = latest.text !== submitted.text;
    const latestOff = latest.connectorsOff ?? [];
    const submittedOff = new Set(submitted.connectorsOff);
    const connectorsChanged =
      latestOff.length !== submittedOff.size || latestOff.some((id) => !submittedOff.has(id));
    const modelChanged =
      !sameDraftModel(latest.model, submitted.model) ||
      !sameDraftProgram(latest.program, submitted.program);
    const sentRefIds = new Set(submitted.attachments.map((attachment) => attachment.refId));
    const remainder: ComposerDraft = {
      ...latest,
      text: textChanged ? latest.text : "",
      mentions: textChanged ? latest.mentions : [],
      quotedAssistantMessage: textChanged ? latest.quotedAssistantMessage : undefined,
      attachments: latest.attachments.filter((attachment) => !sentRefIds.has(attachment.refId)),
      connectorsOff: connectorsChanged ? latest.connectorsOff : undefined,
      model: modelChanged ? latest.model : undefined,
      program: modelChanged ? latest.program : undefined,
      checkout: sameDraftCheckout(latest.checkout, submitted.checkout)
        ? undefined
        : latest.checkout,
    };
    if (isEmptyComposerDraft(remainder)) return false;
    if (
      remainder.text === latest.text &&
      remainder.attachments.length === latest.attachments.length &&
      remainder.connectorsOff === latest.connectorsOff &&
      remainder.model === latest.model &&
      remainder.program === latest.program &&
      remainder.checkout === latest.checkout
    ) {
      return true;
    }
    this.update(ownerOfDraft(latest), {
      text: remainder.text,
      mentions: remainder.mentions,
      attachments: remainder.attachments,
      quotedAssistantMessage: remainder.quotedAssistantMessage,
      connectorsOff: remainder.connectorsOff,
      model: remainder.model,
      program: remainder.program,
      checkout: remainder.checkout,
    });
    return true;
  }

  /**
   * Move an unsent draft to another owner, such as a new session whose folder
   * changed. The source is cleared so it cannot resurface there later (for
   * example when the app reopens the last scratch workspace on launch).
   */
  async carry(from: ComposerDraftKeyInput, to: ComposerDraftKeyInput): Promise<boolean> {
    const fromKey = buildComposerDraftKey(from);
    const toKey = buildComposerDraftKey(to);
    if (fromKey === toKey) return false;
    const source = await this.readForSubmission(from);
    if (!source || isEmptyComposerDraft(source)) return false;
    const destination = await this.readForSubmission(to);
    // Each folder may already have its own unsubmitted Build or kept message. Never overwrite it.
    if (
      (to.surface === "build" || to.surface === "kept") &&
      destination &&
      !isEmptyComposerDraft(destination)
    )
      return false;
    await this.flush(fromKey);

    const attachments: DraftAttachmentRef[] = [];
    for (const attachment of source.attachments) {
      const copied = await this.copyAttachment(attachment, from, fromKey, to, toKey);
      if (copied) attachments.push(copied);
    }
    const connectorsOff = mergeConnectorsOff(this.get(toKey)?.connectorsOff, source.connectorsOff);
    const patch: ComposerDraftPatch = { connectorsOff };
    if (source.model || source.program || hasComposerDraftMessage(source)) {
      // Changing folders carries the submitted route along with the prompt. Never combine
      // the source's text with another draft's provider or independent program.
      patch.model = source.model;
      patch.program = source.program;
      // Branches, transfer paths and check commands belong to the previous folder.
      // Keep guest builds on a guest and isolated tasks isolated.
      patch.checkout = source.checkout
        ? {
            mode: source.checkout.mode,
            ...(source.checkout.computer ? { computer: source.checkout.computer } : {}),
            ...(source.checkout.alternative ? { alternative: source.checkout.alternative } : {}),
            ...(source.checkout.alternativeProgram
              ? { alternativeProgram: source.checkout.alternativeProgram }
              : {}),
            ...(source.checkout.variants ? { variants: source.checkout.variants } : {}),
          }
        : undefined;
    }
    if (hasComposerDraftMessage(source)) {
      Object.assign(patch, {
        text: source.text,
        interactionMode: source.interactionMode,
        mentions: source.mentions,
        quotedAssistantMessage: source.quotedAssistantMessage,
        attachments,
      });
    }
    this.update(to, patch);
    if (this.transport.upsert) {
      await this.flush(toKey);
      if (this.dirtyRevisions.has(toKey))
        throw new Error("Could not save the draft in the selected workspace.");
    }
    await this.clearAfterAcceptedDraft(source, source.revision);
    return true;
  }

  /** The message set aside from this message box. Rejects when it cannot be read. */
  async loadKept(main: ComposerDraftKeyInput): Promise<ComposerDraft | null> {
    const kept = keptOwner(main);
    return this.restore(kept, buildComposerDraftKey(kept));
  }

  /**
   * Trade the message in the box for the one set aside from it. Either may be empty, so this
   * keeps a message, brings one back, or swaps the two. The choices for a new session, such as
   * its model, stay with the box. `onApply` runs right before the box's draft changes.
   * `boxIsEmpty` says that what is stored for the box was just sent and is still being cleared.
   */
  async swapKept(
    main: ComposerDraftKeyInput,
    { onApply, boxIsEmpty = false }: { onApply?: () => void; boxIsEmpty?: boolean } = {},
  ): Promise<KeptSwap | null> {
    const kept = keptOwner(main);
    const mainKey = buildComposerDraftKey(main);
    const keptKey = buildComposerDraftKey(kept);
    if (this.keptSwaps.has(keptKey)) return null;
    this.keptSwaps.add(keptKey);
    const sentRevision = boxIsEmpty ? this.get(mainKey)?.revision : undefined;
    const inBox = () => {
      const draft = this.get(mainKey);
      return draft?.revision === sentRevision ? null : withMessage(draft);
    };
    const copies: { owner: ComposerDraftKeyInput; refs: DraftAttachmentRef[] }[] = [];
    try {
      // Clearing a sent message removes every file of the box, so it has to finish before any
      // file is copied there.
      await this.clearChains.get(mainKey)?.catch(() => false);
      const aside = withMessage(await this.loadKept(main));
      await this.readForSubmission(main);
      const files = inBox()?.attachments ?? [];
      const toKept: DraftAttachmentRef[] = [];
      const toMain: DraftAttachmentRef[] = [];
      copies.push({ owner: kept, refs: toKept }, { owner: main, refs: toMain });
      for (const file of files) {
        const copied = await this.copyAttachment(file, main, mainKey, kept, keptKey);
        if (!copied) throw new Error(`Could not keep ${file.name}.`);
        toKept.push(copied);
      }
      let missingFiles = 0;
      for (const file of aside?.attachments ?? []) {
        const copied = await this.copyAttachment(file, kept, keptKey, main, mainKey);
        if (copied) toMain.push(copied);
        else missingFiles += 1;
      }

      // Words typed while the files were copied go along; other files would be left behind.
      const typed = inBox();
      if (!typed && !aside) return null;
      const before = files.map((file) => file.refId).join();
      if ((typed?.attachments ?? []).map((file) => file.refId).join() !== before) {
        throw new Error("The files changed meanwhile.");
      }

      if (typed) {
        this.update(kept, messageOf(typed, toKept));
        // A second try follows a revision another window saved meanwhile.
        for (let attempt = 0; attempt < 2 && this.dirtyRevisions.has(keptKey); attempt += 1) {
          await this.flush(keptKey);
        }
        if (this.transport.upsert && this.dirtyRevisions.has(keptKey)) {
          if (aside) this.update(kept, messageOf(aside, aside.attachments));
          else this.forget(keptKey);
          throw new Error("Could not save the message.");
        }
        // What was typed during that save stays in the box rather than being lost.
        if (this.get(mainKey)?.text !== typed.text) {
          if (aside) this.update(kept, messageOf(aside, aside.attachments));
          else await this.clearKept(kept);
          throw new Error("The message changed meanwhile.");
        }
      }
      copies.length = 0;
      onApply?.();
      this.update(main, messageOf(aside, toMain));
      await this.flush(mainKey);
      if (typed) {
        await this.releaseAttachments(main, files);
        await this.releaseAttachments(kept, aside?.attachments ?? []);
      } else if (!this.transport.upsert || !this.dirtyRevisions.has(mainKey)) {
        // Only once the box's draft is saved may the kept one go.
        await this.clearKept(kept);
      }
      return { result: typed ? (aside ? "swapped" : "kept") : "restored", missingFiles };
    } finally {
      for (const { owner, refs } of copies) await this.releaseAttachments(owner, refs);
      this.keptSwaps.delete(keptKey);
    }
  }

  async discardKept(main: ComposerDraftKeyInput): Promise<void> {
    await this.loadKept(main);
    await this.clearKept(keptOwner(main));
  }

  /** A new session's kept message follows its folder, unless that folder has one already. */
  async carryKept(from: ComposerDraftKeyInput, to: ComposerDraftKeyInput): Promise<void> {
    await Promise.all([this.loadKept(from), this.loadKept(to)]);
    await this.carry(keptOwner(from), keptOwner(to));
  }

  private async clearKept(kept: ComposerDraftKeyInput): Promise<void> {
    const draft = this.get(buildComposerDraftKey(kept));
    if (draft) await this.clearAfterAcceptedDraft(draft, draft.revision);
  }

  private forget(key: string): void {
    const timer = this.timers.get(key);
    if (timer) clearTimeout(timer);
    this.timers.delete(key);
    this.drafts.delete(key);
    this.dirtyRevisions.delete(key);
    this.emit(key, null);
  }

  private async releaseAttachments(
    owner: ComposerDraftKeyInput,
    refs: readonly DraftAttachmentRef[],
  ): Promise<void> {
    const request = toOwnerRequest(owner, buildComposerDraftKey(owner));
    for (const { refId } of refs) {
      // Best effort: the next start removes files that no draft names.
      await this.transport.releaseAttachment?.({ ...request, refId }).catch(() => undefined);
    }
  }

  private async copyAttachment(
    attachment: DraftAttachmentRef,
    from: ComposerDraftKeyInput,
    fromKey: string,
    to: ComposerDraftKeyInput,
    toKey: string,
  ): Promise<DraftAttachmentRef | null> {
    if (!this.transport.putAttachment) return null;
    try {
      const result = await this.transport.putAttachment({
        ...toOwnerRequest(to, toKey),
        name: attachment.name,
        size: attachment.size,
        ...(attachment.mimeType ? { mimeType: attachment.mimeType } : {}),
        copyFrom: { ...toOwnerRequest(from, fromKey), refId: attachment.refId },
      });
      const ref = result as DraftAttachmentRef | null;
      return ref && typeof ref.refId === "string" ? ref : null;
    } catch {
      // A file that can no longer be copied is dropped, like any other
      // unavailable draft attachment; the text still moves.
      return null;
    }
  }

  /**
   * Drops a session's saved drafts from memory, because another window edits them from now on.
   * The next load reads them again. An edit that is not saved yet stays.
   */
  forgetTask(taskId: string): void {
    for (const [key, draft] of this.drafts) {
      if (draft.taskId !== taskId || this.dirtyRevisions.has(key)) continue;
      this.drafts.delete(key);
      this.loadGenerations.set(key, (this.loadGenerations.get(key) ?? 0) + 1);
      this.emit(key, null);
    }
  }

  async flushAll(): Promise<void> {
    await Promise.all([...this.drafts.keys()].map((key) => this.flush(key)));
  }

  private schedulePersist(key: string): void {
    if (!this.transport.upsert) return;
    const previous = this.timers.get(key);
    if (previous) clearTimeout(previous);
    const timer = setTimeout(() => {
      this.timers.delete(key);
      void this.flush(key);
    }, this.debounceMs);
    this.timers.set(key, timer);
  }

  private emit(key: string, draft: ComposerDraft | null): void {
    for (const listener of this.listeners.get(key) ?? []) listener(draft);
  }
}

export interface KeptSwap {
  result: "kept" | "restored" | "swapped";
  /** Files of the message that came back which no longer exist. */
  missingFiles: number;
}

function keptOwner(main: ComposerDraftKeyInput): ComposerDraftKeyInput {
  return { ...main, surface: "kept" };
}

function withMessage(draft: ComposerDraft | null): ComposerDraft | null {
  return draft && hasComposerDraftMessage(draft) ? draft : null;
}

function messageOf(
  draft: ComposerDraft | null,
  attachments: DraftAttachmentRef[],
): ComposerDraftPatch {
  return {
    text: draft?.text ?? "",
    mentions: draft?.mentions ?? [],
    quotedAssistantMessage: draft?.quotedAssistantMessage,
    attachments,
  };
}

function isLaunchDraft(input: ComposerDraftKeyInput): boolean {
  return (
    isNewLocalMainDraft(input) ||
    (input.surface === "build" && input.scope === "local" && !input.taskId)
  );
}

function isEmptyComposerDraft(draft: ComposerDraft): boolean {
  return (
    !hasComposerDraftMessage(draft) &&
    !draft.connectorsOff?.length &&
    !draft.model &&
    !draft.program &&
    !draft.checkout
  );
}

export function hasComposerDraftMessage(draft: ComposerDraft): boolean {
  return Boolean(
    draft.text.trim() ||
    draft.mentions.length ||
    draft.attachments.length ||
    draft.quotedAssistantMessage,
  );
}

function ownerOfDraft(draft: ComposerDraft): ComposerDraftKeyInput {
  return {
    scope: draft.remoteDeviceId ? "remote" : "local",
    workspaceId: draft.workspaceId,
    taskId: draft.taskId,
    surface: draft.surface,
    remoteDeviceId: draft.remoteDeviceId,
  };
}

function toOwnerRequest(input: ComposerDraftKeyInput, draftKey: string) {
  return {
    draftKey,
    scope: input.scope,
    workspaceId: input.workspaceId,
    surface: input.surface ?? "main",
    taskId: input.taskId ?? null,
    ...(input.remoteDeviceId ? { remoteDeviceId: input.remoteDeviceId } : {}),
  };
}

export function createWindowComposerDraftTransport(): ComposerDraftTransport {
  const api = typeof window !== "undefined" ? window.electronAPI : undefined;
  return {
    get: api?.getComposerDraft,
    upsert: api?.upsertComposerDraft,
    clear: api?.clearComposerDraft,
    putAttachment: api?.putComposerDraftAttachment,
    releaseAttachment: api?.releaseComposerDraftAttachment,
  };
}

export const composerDraftStore = new ComposerDraftStore({
  transport: createWindowComposerDraftTransport(),
});
