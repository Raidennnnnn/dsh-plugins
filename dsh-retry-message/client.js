window.__ModuleLoader__.load({
  id: '@local/dsh-retry-message',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'retryMessage'
    const SLOT = 'conversation.chat.user.before'
    const DRAFT_KEY_PREFIX = 'dsh.conversation.'
    /** Build fingerprint written into diagnostics so a stale module is unmistakable. */
    const BUILD = 'retry-message-2026-12-01-b'

    const DICTS = {
      zh: {
        rerun: '重跑这条消息',
        rerunHint: '内容不改，从这条消息重新跑一轮',
        edit: '改写后重跑',
        editHint: '把这条消息填进输入框，改完再发',
        failed: '操作失败',
      },
      en: {
        rerun: 'Rerun this message',
        rerunHint: 'Run this message again without changing it',
        edit: 'Edit and rerun',
        editHint: 'Load this message into the composer, then edit and send',
        failed: 'Action failed',
      },
    }

    /** Plain text of one user node's content blocks, from the node or its data share. */
    function textOf(holder) {
      const data = holder && holder.data !== undefined ? holder.data : holder
      const blocks = data && Array.isArray(data.content) ? data.content : []
      const parts = []
      for (const block of blocks) {
        if (!block) continue
        if ((block.type === 'text' || block.kind === 'text') && typeof block.text === 'string') parts.push(block.text)
      }
      return parts.join('\n').trim()
    }

    /** Latest completed-turn boundary strictly before the given seq. */
    function boundaryBefore(snapshot, seq) {
      let best
      const consider = (value) => {
        if (typeof value !== 'number' || value >= seq) return
        if (best === undefined || value > best) best = value
      }
      const turns = snapshot && snapshot.timeline && snapshot.timeline.turns
      if (turns && typeof turns.values === 'function') {
        for (const turn of turns.values()) {
          if (turn && turn.end) consider(turn.end.seq)
        }
      }
      const ends = snapshot && snapshot.legacy && snapshot.legacy.turnEnds
      if (ends && typeof ends.values === 'function') {
        for (const value of ends.values()) consider(value)
      }
      return best
    }

    /** Turn number owning the given Chat node, from its own location or the Location index. */
    function turnOfNode(snapshot, node) {
      const location = node && node.location
      if (location && (location.kind === 'turn' || location.kind === 'step')) {
        const turn = location.turn
        if (turn && typeof turn.turn === 'number') return turn.turn
      }
      const locations = snapshot && snapshot.locations
      const timeline = snapshot && snapshot.timeline
      if (!locations || typeof locations.getTurn !== 'function' || !timeline) return undefined
      const turns = timeline.turns
      const order = Array.isArray(timeline.turnOrder) && timeline.turnOrder.length > 0
        ? timeline.turnOrder
        : turns && typeof turns.keys === 'function' ? [...turns.keys()] : []
      for (const turn of order) {
        const keys = locations.getTurn(turn)
        if (Array.isArray(keys) && keys.includes(node.key)) return turn
      }
      return undefined
    }

    /** End seq of the latest turn strictly before the given turn number. */
    function boundaryForTurn(snapshot, turn) {
      const turns = snapshot && snapshot.timeline && snapshot.timeline.turns
      if (!turns || typeof turns.entries !== 'function') return undefined
      let best
      for (const [number, location] of turns.entries()) {
        if (typeof number !== 'number' || number >= turn) continue
        const end = location && location.end
        if (!end || typeof end.seq !== 'number') continue
        if (best === undefined || end.seq > best) best = end.seq
      }
      return best
    }

    /** Whether another user message precedes this one in the loaded window. */
    function hasEarlierUser(snapshot, seq) {
      const nodes = snapshot && snapshot.nodes
      if (!nodes || typeof nodes.values !== 'function') return false
      for (const node of nodes.values()) {
        if (node && node.kind === 'user' && typeof node.seq === 'number' && node.seq < seq) return true
      }
      return false
    }

    /** Seed the child conversation's persisted draft so its composer opens filled. */
    function seedDraft(childId, text) {
      try {
        const key = DRAFT_KEY_PREFIX + childId
        const raw = window.localStorage.getItem(key)
        let state = {}
        if (raw !== null) {
          try {
            const parsed = JSON.parse(raw)
            if (parsed && typeof parsed === 'object') state = parsed
          } catch (_error) {
            state = {}
          }
        }
        state.draft = text
        window.localStorage.setItem(key, JSON.stringify(state))
      } catch (_error) {
        // Browser storage unavailable: the branch opens with an empty composer.
      }
    }

    /** Image attachment refs carried by one user node. */
    function imagesOf(holder) {
      const data = holder && holder.data !== undefined ? holder.data : holder
      const blocks = data && Array.isArray(data.content) ? data.content : []
      const refs = []
      for (const block of blocks) {
        if (block && block.type === 'image' && block.attachment) refs.push(block.attachment)
      }
      return refs
    }

    /** Bounded local diagnostic trail for this plugin, readable from browser storage. */
    const DIAG_KEY = 'dsh-retry-diag'
    function diag(step, detail) {
      try {
        const raw = window.localStorage.getItem(DIAG_KEY)
        const list = raw === null ? [] : JSON.parse(raw)
        const entries = Array.isArray(list) ? list : []
        entries.push({ at: new Date().toISOString(), step, detail })
        while (entries.length > 40) entries.shift()
        window.localStorage.setItem(DIAG_KEY, JSON.stringify(entries))
      } catch (_error) {
        // Diagnostics must never break the feature.
      }
    }

    /** Unwrap a Session binding into its outward face and session-scoped context. */
    function unwrapBinding(sessions, sessionId, binding) {
      if (binding === undefined || binding === null) return undefined
      const face = binding.session !== undefined ? binding.session : binding
      let scope = binding.ctx !== undefined ? binding.ctx : undefined
      if (scope === undefined && typeof sessions.scope === 'function') {
        try { scope = sessions.scope(sessionId) } catch (_error) { scope = undefined }
      }
      try {
        const proto = Object.getPrototypeOf(binding)
        const faceProto = binding.session !== undefined ? Object.getPrototypeOf(binding.session) : undefined
        diag('shape', {
          bindingKeys: Object.keys(binding).slice(0, 12),
          bindingProto: proto ? Object.getOwnPropertyNames(proto).slice(0, 20) : null,
          hasSession: binding.session !== undefined,
          faceKeys: binding.session !== undefined ? Object.keys(binding.session).slice(0, 12) : null,
          faceProto: faceProto ? Object.getOwnPropertyNames(faceProto).slice(0, 25) : null,
          faceReader: binding.session !== undefined && typeof binding.session.readAttachment === 'function',
          directReader: typeof binding.readAttachment === 'function',
          hasScope: scope !== undefined,
        })
      } catch (_error) {
        // Shape reporting is best effort.
      }
      return { face, scope }
    }

    /** Run one operation against a Session face and its scoped context, retaining it for the duration. */
    async function withSession(sessions, sessionId, operation) {
      if (typeof sessions.using === 'function') {
        let result
        let ran = false
        try {
          await sessions.using(sessionId, {}, async (binding) => {
            ran = true
            const resolved = unwrapBinding(sessions, sessionId, binding)
            result = await operation(resolved && resolved.face, resolved && resolved.scope)
          })
        } catch (error) {
          diag('withSession:using-throw', { ran, message: String(error && error.message ? error.message : error) })
          throw error
        }
        diag('withSession:using', { ran })
        return result
      }
      const reference = typeof sessions.retain === 'function'
        ? sessions.retain(sessionId, { source: 'retry-message' })
        : undefined
      try {
        let binding = reference && reference.binding
        if (!binding && reference && reference.ready) binding = await reference.ready
        if (!binding && typeof sessions.binding === 'function') binding = sessions.binding(sessionId)
        const resolved = unwrapBinding(sessions, sessionId, binding)
        diag('withSession:retain', { face: resolved !== undefined && resolved.face !== undefined, scope: resolved !== undefined && resolved.scope !== undefined })
        if (resolved === undefined) return undefined
        return await operation(resolved.face, resolved.scope)
      } finally {
        if (reference && typeof reference.release === 'function') reference.release()
      }
    }

    /** Raw bytes of one image, through the conversation UI's authorized URL. */
    async function fetchImageBytes(ctx, sessionId, ref) {
      try {
        let ui
        try {
          ui = ctx.uiConversation
        } catch (error) {
          diag('bytes:prop-throw', { message: String(error && error.message ? error.message : error) })
        }
        if (ui === undefined && typeof ctx.get === 'function') {
          try {
            ui = ctx.get('uiConversation')
          } catch (error) {
            diag('bytes:get-throw', { message: String(error && error.message ? error.message : error) })
          }
        }
        if (ui === undefined || typeof ui.imageUrl !== 'function') {
          diag('bytes:no-ui', { hasUi: ui !== undefined })
          return undefined
        }
        let href
        try {
          const produced = ui.imageUrl(sessionId, ref)
          const value = await Promise.resolve(produced)
          href = typeof value === 'string' ? value : value && (typeof value.url === 'string' ? value.url : undefined)
          diag('bytes:url', { id: ref && ref.id, kind: typeof value, hasHref: typeof href === 'string' && href !== '' })
        } catch (error) {
          diag('bytes:url-throw', { message: String(error && error.message ? error.message : error) })
          return undefined
        }
        if (typeof href !== 'string' || href === '') return undefined
        try {
          const response = await window.fetch(href)
          if (!response.ok) {
            diag('bytes:status', { status: response.status })
            return undefined
          }
          const buffer = new Uint8Array(await response.arrayBuffer())
          diag('bytes:fetched', { bytes: buffer.length })
          return buffer.length === 0 ? undefined : buffer
        } catch (error) {
          diag('bytes:fetch-throw', { message: String(error && error.message ? error.message : error) })
          return undefined
        }
      } catch (error) {
        diag('bytes:ui-throw', { message: String(error && error.message ? error.message : error) })
        return undefined
      }
    }

    /** Raw bytes of one image, falling back to the Session face reader. */
    async function imageBytes(ctx, sessionId, ref) {
      const fetched = await fetchImageBytes(ctx, sessionId, ref)
      if (fetched !== undefined) return fetched
      let bytes
      try {
        bytes = await withSession(ctx.sessions, sessionId, async (face) => {
          diag('bytes:face', { hasFace: face !== undefined, reader: face !== undefined && typeof face.readAttachment === 'function' })
          if (face === undefined || typeof face.readAttachment !== 'function') return undefined
          try {
            const result = await face.readAttachment(ref)
            if (!result || result.ok !== true) {
              diag('bytes:read-fail', { error: result && result.ok === false ? JSON.stringify(result.error).slice(0, 160) : undefined })
              return undefined
            }
            return result.value.data
          } catch (error) {
            diag('bytes:read-throw', { message: String(error && error.message ? error.message : error) })
            return undefined
          }
        })
      } catch (error) {
        diag('bytes:session-throw', { message: String(error && error.message ? error.message : error) })
        return undefined
      }
      return bytes
    }

    /** Poll for a Session's composer facade and run one operation on it; never throws. */
    async function withFacade(sessions, conversation, childId, budgetMs, operation) {
      const deadline = Date.now() + budgetMs
      let attempts = 0
      while (Date.now() < deadline) {
        attempts += 1
        try {
          const scope = typeof sessions.scope === 'function' ? sessions.scope(childId) : undefined
          if (scope !== undefined) {
            const facade = conversation.input.for(scope)
            if (facade !== undefined && (await operation(facade, attempts)) === true) return true
          } else if (attempts === 1) {
            diag('facade:no-scope', { childId })
          }
        } catch (error) {
          diag('facade:throw', { attempt: attempts, message: String(error && error.message ? error.message : error) })
        }
        await new Promise((resolve) => { setTimeout(resolve, 150) })
      }
      try {
        const done = await withSession(sessions, childId, async (_face, scope) => {
          if (scope === undefined) return false
          try {
            const facade = conversation.input.for(scope)
            return facade === undefined ? false : (await operation(facade, attempts + 1)) === true
          } catch (error) {
            diag('facade:using-op-throw', { message: String(error && error.message ? error.message : error) })
            return false
          }
        })
        return done === true
      } catch (error) {
        diag('facade:using-throw', { message: String(error && error.message ? error.message : error) })
        return false
      }
    }

    /** Base64 payload of raw attachment bytes. */
    function toBase64(bytes) {
      let binary = ''
      const chunk = 0x8000
      for (let index = 0; index < bytes.length; index += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(index, index + chunk))
      }
      return window.btoa(binary)
    }

    /** File name for a re-staged image. */
    function imageName(ref) {
      if (typeof ref.name === 'string' && ref.name !== '') return ref.name
      const type = typeof ref.mediaType === 'string' ? ref.mediaType : 'image/png'
      return 'image.' + (type.split('/')[1] || 'png')
    }

    function iconSvg(paths) {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        style: { display: 'block' },
      }, paths.map((d, index) => h('path', { key: index, d })))
    }

    const RERUN_PATHS = ['M13 8a5 5 0 1 1-1.6-3.7', 'M13 3.2V6h-2.8']
    const EDIT_PATHS = ['M3.2 12.8l.7-2.6 6.4-6.4 1.9 1.9-6.4 6.4-2.6.7z', 'M9.3 4.9l1.9 1.9']

    function Row(props) {
      const { t, useChat, sessionId, matched, branch, send, open, seed, inlineImages, stageImages, prefill, submit } = props
      const snapshot = useChat ? useChat((value) => value) : undefined
      const [busy, setBusy] = React.useState(false)
      const [failed, setFailed] = React.useState(false)

      const node = React.useMemo(() => {
        if (!snapshot || !snapshot.nodes || typeof snapshot.nodes.values !== 'function') return undefined
        const source = matched && matched.source
        for (const candidate of snapshot.nodes.values()) {
          if (!candidate || candidate.kind !== 'user') continue
          const candidateSource = candidate.data ? candidate.data.source : candidate.source
          if (candidateSource === source) return candidate
        }
        return undefined
      }, [snapshot, matched])

      const text = node === undefined ? '' : textOf(node)
      const images = node === undefined ? [] : imagesOf(node)
      if (node === undefined || sessionId === undefined || (text === '' && images.length === 0)) return null

      const action = (mode) => async () => {
        if (busy) return
        setBusy(true)
        setFailed(false)
        diag('click', { build: BUILD, mode, textLength: text.length, images: images.length, seq: node.seq, turn: node.location && node.location.turn ? node.location.turn.turn : undefined })
        try {
          let childId
        try {
          childId = await branch(sessionId, snapshot, node)
          diag('step:branch', { childId })
        } catch (error) {
          diag('step:branch-throw', { message: String(error && error.message ? error.message : error) })
          setFailed(true)
          setBusy(false)
          return
        }
        // Land on the branch and fill its text first: images are a bonus, not a prerequisite.
        try {
          await open(childId)
          diag('step:open', { childId })
        } catch (error) {
          diag('step:open-throw', { message: String(error && error.message ? error.message : error) })
        }
        if (mode === 'edit') seed(childId, text)
        try {
          await prefill(childId, text, [])
          diag('step:text', { length: text.length })
        } catch (error) {
          diag('step:text-throw', { message: String(error && error.message ? error.message : error) })
        }
        if (images.length > 0) {
          try {
            const staged = await stageImages(sessionId, childId, images)
            diag('step:staged', { ids: staged.length })
            if (staged.length > 0) await prefill(childId, '', staged)
          } catch (error) {
            diag('step:images-throw', { message: String(error && error.message ? error.message : error) })
          }
        }
        if (mode === 'rerun') {
          try {
            const submitted = await submit(childId)
            diag('step:submit', { submitted })
            if (!submitted) {
              const parts = await inlineImages(sessionId, images)
              await send(childId, text, parts)
            }
          } catch (error) {
            diag('step:submit-throw', { message: String(error && error.message ? error.message : error) })
          }
        }
        } catch (_error) {
          setFailed(true)
        } finally {
          setBusy(false)
        }
      }

      const button = (label, hint, paths, onClick) => h('button', {
        type: 'button',
        title: hint,
        'aria-label': label,
        disabled: busy,
        onClick,
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: 22,
          height: 22,
          padding: 0,
          border: 'none',
          borderRadius: 5,
          background: 'transparent',
          color: 'inherit',
          opacity: busy ? 0.35 : 0.55,
          cursor: busy ? 'default' : 'pointer',
        },
      }, iconSvg(paths))

      return h('div', {
        'data-retry-message-row': '',
        style: {
          display: 'flex',
          gap: 2,
          alignItems: 'center',
          justifyContent: 'flex-end',
          minHeight: 22,
          marginBottom: 2,
        },
      },
        failed
          ? h('span', { style: { fontSize: 11, opacity: 0.75, marginRight: 4 } }, t('failed'))
          : null,
        button(t('rerun'), t('rerunHint'), RERUN_PATHS, () => { void action('rerun')() }),
        button(t('edit'), t('editHint'), EDIT_PATHS, () => { void action('edit')() }),
      )
    }

    return {
      inject: ['slots', 'locale', 'sessions', 'uiWorkspace'],
      apply(ctx) {
        diag('build', { build: BUILD, at: new Date().toISOString() })
        ctx.effect(() => ctx.locale.register(NS, DICTS), 'retry-message: dictionaries')

        ctx.slots.inject(SLOT, () => ctx.slots.register({
          name: SLOT,
          id: 'retry-message',
          locale: NS,
          priority: 10,
          select: (owner) => (owner && owner.kind === 'user' ? { source: owner.source } : null),
          inject: () => ({
            branch: async (sessionId, snapshot, node) => {
              const turn = turnOfNode(snapshot, node)
              const boundary = turn !== undefined
                ? boundaryForTurn(snapshot, turn)
                : boundaryBefore(snapshot, node.seq)
              if (boundary !== undefined) {
                return ctx.sessions.fork({ sessionId, atSeq: boundary, increaseTitle: true })
              }
              const isFirstTurn = turn === undefined || turn <= 1
              if (!isFirstTurn || hasEarlierUser(snapshot, node.seq)) {
                throw new Error('no completed turn precedes this message')
              }
              const list = ctx.sessions.list && ctx.sessions.list.getSnapshot
                ? ctx.sessions.list.getSnapshot().byId[sessionId]
                : undefined
              if (list === undefined) throw new Error('source session is not listed')
              const options = {}
              if (list.workspaceId !== undefined) options.workspaceId = list.workspaceId
              if (list.cwd !== undefined) options.cwd = list.cwd
              return ctx.sessions.create(options)
            },
            open: async (childId) => {
              await Promise.resolve(ctx.uiWorkspace.openSession(childId))
            },
            seed: (childId, value) => { seedDraft(childId, value) },
            inlineImages: async (sessionId, refs) => {
              if (refs.length === 0) return []
              const collected = []
              for (const ref of refs) {
                const bytes = await imageBytes(ctx, sessionId, ref)
                if (bytes === undefined) continue
                collected.push({
                  type: 'image',
                  mediaType: ref.mediaType,
                  data: toBase64(bytes),
                  ...ref.name === undefined ? {} : { name: ref.name },
                })
              }
              diag('inline:collected', { wanted: refs.length, got: collected.length })
              return collected
            },
            stageImages: async (sessionId, childId, refs) => {
              if (refs.length === 0) return []
              const conversation = ctx.get('conversation')
              if (conversation === undefined || typeof conversation.createDrafts !== 'function') {
                diag('stage:no-conversation', {})
                return []
              }
              const files = []
              for (const ref of refs) {
                const bytes = await imageBytes(ctx, sessionId, ref)
                if (bytes === undefined) continue
                // A copy keeps the browser-owned File independent of the fetched buffer view.
                files.push(new File([bytes.slice()], imageName(ref), { type: ref.mediaType }))
              }
              diag('stage:files', { wanted: refs.length, got: files.length })
              if (files.length === 0) return []
              try {
                // uploadImages=false keeps the image inline with the prompt: no upload race before sending.
                const drafts = conversation.createDrafts(childId, files, false)
                const ids = drafts.map((draft) => draft.id)
                diag('stage:created', { count: ids.length })
                return ids
              } catch (error) {
                diag('stage:create-throw', { message: String(error && error.message ? error.message : error) })
                return []
              }
            },
            prefill: async (childId, value, ids) => {
              const attachments = Array.isArray(ids) ? ids : []
              if (value === '' && attachments.length === 0) return
              const conversation = ctx.get('conversation')
              if (conversation === undefined || !conversation.input) {
                diag('prefill:no-conversation', {})
                return
              }
              const applied = await withFacade(ctx.sessions, conversation, childId, 5000, async (facade, attempt) => {
                if (value !== '' && typeof facade.setDraft === 'function') facade.setDraft(value)
                const ok = attachments.length === 0
                  ? true
                  : typeof facade.addAttachments === 'function' ? facade.addAttachments(attachments) : false
                diag('prefill:applied', { attempt, text: value !== '', attachments: attachments.length, ok })
                return ok
              })
              if (!applied) diag('prefill:gave-up', { childId })
            },
            submit: async (childId) => {
              const conversation = ctx.get('conversation')
              if (conversation === undefined || !conversation.input) {
                diag('submit:no-conversation', {})
                return false
              }
              const sent = await withFacade(ctx.sessions, conversation, childId, 5000, async (facade, attempt) => {
                if (typeof facade.submit !== 'function') {
                  if (attempt === 1) diag('submit:no-submit', {})
                  return false
                }
                facade.submit('queue', 'click')
                diag('submit:sent', { attempt })
                return true
              })
              if (!sent) diag('submit:gave-up', { childId })
              return sent
            },
            send: async (childId, value, parts) => {
              const content = []
              if (value !== '') content.push({ type: 'text', text: value })
              if (Array.isArray(parts)) content.push(...parts)
              if (content.length === 0) throw new Error('nothing to send')
              await withSession(ctx.sessions, childId, async (face) => {
                if (face === undefined || typeof face.prompt !== 'function') {
                  diag('send:no-face', { hasFace: face !== undefined })
                  throw new Error('child session face unavailable')
                }
                await face.prompt(content, 'queue')
                diag('send:sent', { text: value !== '', blocks: content.length })
              })
            },
          }),
        }, Row))
      },
    }
  },
})