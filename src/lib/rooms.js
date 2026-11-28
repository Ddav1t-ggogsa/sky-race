import { createRealtimeClient } from './supabase.js'

const MAX_PLAYERS = 6
const ROOM_CODE_CHARACTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const ROOM_STATE_EVENT = 'room-state'
const ROOM_ACTION_EVENT = 'room-action'
const RACE_START_EVENT = 'race-start'

function makeRoomCode() {
  return Array.from({ length: 5 }, () => (
    ROOM_CODE_CHARACTERS[Math.floor(Math.random() * ROOM_CODE_CHARACTERS.length)]
  )).join('')
}

function cleanName(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, 18) : ''
}

function createId() {
  return window.crypto.randomUUID()
}

export function createRoomConnection({ onRoom, onStatus, onRaceStart, onError }) {
  const realtime = createRealtimeClient()
  const playerId = createId()
  let channel = null
  let room = null
  let joinTimer = null
  let resolveJoin = null

  const setRoom = (nextRoom) => {
    if (nextRoom) {
      nextRoom = {
        ...nextRoom,
        players: nextRoom.players.map((player) => ({
          ...player,
          isHost: player.id === nextRoom.hostId,
        })),
      }
    }
    room = nextRoom
    onRoom(nextRoom)
    if (resolveJoin && nextRoom?.players.some((player) => player.id === playerId)) {
      window.clearTimeout(joinTimer)
      resolveJoin(nextRoom)
      resolveJoin = null
    }
  }

  const send = async (event, payload) => {
    if (!channel) throw new Error('The Supabase room connection is not open.')
    const result = await channel.send({ type: 'broadcast', event, payload })
    if (result !== 'ok') throw new Error(`Supabase could not send room update: ${result}`)
  }

  const publishRoom = () => send(ROOM_STATE_EVENT, { room })

  const handleAction = async (action) => {
    if (!room || room.hostId !== playerId || !action || typeof action !== 'object') return

    if (action.type === 'join') {
      const name = cleanName(action.name)
      if (!name || room.status !== 'waiting' || room.players.length >= MAX_PLAYERS) return
      if (room.players.some((player) => player.id === action.playerId)) {
        await publishRoom()
        return
      }
      setRoom({
        ...room,
        players: [...room.players, {
          id: action.playerId,
          name,
          isHost: false,
          ready: false,
          score: null,
          finished: false,
        }],
      })
      await publishRoom()
      return
    }

    if (action.type === 'ready') {
      if (room.status !== 'waiting') return
      const players = room.players.map((player) => (
        player.id === action.playerId ? { ...player, ready: Boolean(action.ready) } : player
      ))
      if (!players.some((player) => player.id === action.playerId)) return
      setRoom({ ...room, players })
      await publishRoom()
      return
    }

    if (action.type === 'start') {
      if (
        action.playerId !== room.hostId ||
        room.status !== 'waiting' ||
        room.players.length < 2 ||
        !room.players.every((player) => player.ready)
      ) return
      const roundId = createId()
      const startAt = Date.now() + 2500
      setRoom({
        ...room,
        status: 'racing',
        roundId,
        players: room.players.map((player) => ({
          ...player,
          score: null,
          finished: false,
        })),
      })
      await publishRoom()
      await send(RACE_START_EVENT, { roundId, startAt })
      onRaceStart({ roundId, startAt })
      return
    }

    if (action.type === 'finish') {
      const score = action.score
      if (room.status !== 'racing' || !Number.isInteger(score) || score < 0 || score > 999) return
      const players = room.players.map((player) => (
        player.id === action.playerId
          ? { ...player, score, finished: true }
          : player
      ))
      if (!players.some((player) => player.id === action.playerId)) return
      setRoom({
        ...room,
        players,
        status: players.every((player) => player.finished) ? 'results' : 'racing',
      })
      await publishRoom()
      return
    }

    if (action.type === 'rematch') {
      if (action.playerId !== room.hostId || room.status !== 'results') return
      setRoom({
        ...room,
        status: 'waiting',
        roundId: null,
        players: room.players.map((player) => ({
          ...player,
          ready: false,
          score: null,
          finished: false,
        })),
      })
      await publishRoom()
    }
  }

  const reconcilePresence = async () => {
    if (!room || !channel) return
    const connectedIds = new Set(Object.keys(channel.presenceState()))
    const players = room.players.filter((player) => connectedIds.has(player.id))
    if (!players.length) return

    const currentHostPresent = connectedIds.has(room.hostId)
    const hostId = currentHostPresent ? room.hostId : players[0].id
    const status = room.status === 'racing' && players.every((player) => player.finished)
      ? 'results'
      : room.status
    const changed = players.length !== room.players.length || hostId !== room.hostId || status !== room.status
    if (!changed) return

    setRoom({ ...room, players, hostId, status })
    if (hostId === playerId) await publishRoom()
  }

  const openChannel = async (code, name) => {
    onStatus('connecting')
    const nextChannel = realtime.channel(`room:${code}`, {
      config: {
        broadcast: { ack: true, self: false },
        presence: { key: playerId },
      },
    })
    channel = nextChannel

    nextChannel
      .on('broadcast', { event: ROOM_STATE_EVENT }, ({ payload }) => {
        if (payload?.room) setRoom(payload.room)
      })
      .on('broadcast', { event: ROOM_ACTION_EVENT }, ({ payload }) => {
        void handleAction(payload).catch((error) => {
          onError(error instanceof Error ? error.message : String(error))
        })
      })
      .on('broadcast', { event: RACE_START_EVENT }, ({ payload }) => {
        onRaceStart(payload)
      })
      .on('presence', { event: 'sync' }, () => {
        void reconcilePresence().catch((error) => {
          onError(error instanceof Error ? error.message : String(error))
        })
      })

    try {
      await new Promise((resolve, reject) => {
        let settled = false
        nextChannel.subscribe(async (status, error) => {
          if (status === 'SUBSCRIBED' && !settled) {
            onStatus('online')
            try {
              await nextChannel.track({ id: playerId, name })
              settled = true
              resolve()
            } catch (trackError) {
              settled = true
              reject(trackError)
            }
          } else if (
            !settled &&
            (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED')
          ) {
            settled = true
            onStatus('offline')
            if (error) onError(error.message)
            reject(new Error('Could not connect to Supabase Realtime. Check that Realtime is enabled for your project.'))
          }
        })
      })
    } catch (error) {
      await nextChannel.unsubscribe()
      if (channel === nextChannel) channel = null
      onStatus('offline')
      throw error
    }
  }

  const sendAction = async (action) => {
    if (!room) throw new Error('Join a room before changing its state.')
    if (room.hostId === playerId) {
      await handleAction({ ...action, playerId })
    } else {
      await send(ROOM_ACTION_EVENT, { ...action, playerId })
    }
  }

  return {
    playerId,
    async createRoom(rawName) {
      const name = cleanName(rawName)
      if (!name) throw new Error('Enter a player name first.')

      for (let attempt = 0; attempt < 4; attempt += 1) {
        const code = makeRoomCode()
        await openChannel(code, name)
        const occupied = Object.keys(channel.presenceState()).length > 1
        if (occupied) {
          await channel.unsubscribe()
          channel = null
          continue
        }

        const createdRoom = {
          code,
          hostId: playerId,
          status: 'waiting',
          roundId: null,
          players: [{
            id: playerId,
            name,
            isHost: true,
            ready: false,
            score: null,
            finished: false,
          }],
        }
        setRoom(createdRoom)
        await publishRoom()
        return createdRoom
      }

      throw new Error('Could not find an unused room code. Please try again.')
    },
    async joinRoom(rawName, rawCode) {
      const name = cleanName(rawName)
      const code = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : ''
      if (!name) throw new Error('Enter a player name first.')
      if (!/^[A-HJ-NP-Z2-9]{5}$/.test(code)) throw new Error('Enter a valid five-character room code.')

      await openChannel(code, name)

      const roomPromise = new Promise((resolve, reject) => {
        resolveJoin = resolve
        joinTimer = window.setTimeout(() => {
          resolveJoin = null
          joinTimer = null
          reject(new Error('That room did not respond. Check the code and try again.'))
        }, 6000)
      })
      try {
        await send(ROOM_ACTION_EVENT, { type: 'join', playerId, name })
        return await roomPromise
      } catch (error) {
        if (joinTimer) window.clearTimeout(joinTimer)
        joinTimer = null
        resolveJoin = null
        await channel?.untrack()
        await channel?.unsubscribe()
        channel = null
        setRoom(null)
        onStatus('offline')
        throw error
      }
    },
    async setReady(ready) {
      await sendAction({ type: 'ready', ready })
    },
    async startRace() {
      await sendAction({ type: 'start' })
    },
    async finishRace(score) {
      await sendAction({ type: 'finish', score })
    },
    async rematch() {
      await sendAction({ type: 'rematch' })
    },
    async leaveRoom() {
      if (joinTimer) window.clearTimeout(joinTimer)
      resolveJoin = null
      setRoom(null)
      if (channel) {
        await channel.untrack()
        await channel.unsubscribe()
      }
      channel = null
      await realtime.removeAllChannels()
      onStatus('offline')
    },
    async disconnect() {
      if (joinTimer) window.clearTimeout(joinTimer)
      if (channel) await channel.untrack()
      await realtime.removeAllChannels()
      channel = null
    },
  }
}
