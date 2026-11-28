import { createServer } from 'node:http'
import { randomInt, randomUUID } from 'node:crypto'
import { Server } from 'socket.io'

const port = Number(process.env.PORT) || 3001
const maxPlayers = 6
const roomCodes = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const allowedOrigins = (process.env.CLIENT_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim())

const httpServer = createServer((request, response) => {
  if (request.url === '/health') {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ status: 'ok' }))
    return
  }
  response.writeHead(404)
  response.end()
})

const io = new Server(httpServer, {
  cors: {
    origin: allowedOrigins,
    methods: ['GET', 'POST'],
  },
})

const rooms = new Map()

function makeRoomCode() {
  let code
  do {
    code = Array.from({ length: 5 }, () => roomCodes[randomInt(roomCodes.length)]).join('')
  } while (rooms.has(code))
  return code
}

function cleanName(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, 18) : ''
}

function serializeRoom(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    status: room.status,
    roundId: room.roundId,
    players: [...room.players.values()].map((player) => ({
      id: player.id,
      name: player.name,
      isHost: player.id === room.hostId,
      ready: player.ready,
      score: player.score,
      finished: player.finished,
    })),
  }
}

function publishRoom(room) {
  io.to(room.code).emit('room:update', serializeRoom(room))
}

function getRoomFor(socket, acknowledge) {
  const code = socket.data.roomCode
  const room = code ? rooms.get(code) : undefined
  if (!room) {
    acknowledge?.({ ok: false, error: 'You are not in a room.' })
    return null
  }
  return room
}

function removePlayer(socket) {
  const room = rooms.get(socket.data.roomCode)
  if (!room) return

  room.players.delete(socket.id)
  socket.leave(room.code)
  socket.data.roomCode = null

  if (room.players.size === 0) {
    rooms.delete(room.code)
    return
  }

  if (!room.players.has(room.hostId)) {
    room.hostId = room.players.keys().next().value
  }

  if (room.status === 'racing' && [...room.players.values()].every((player) => player.finished)) {
    room.status = 'results'
  }
  publishRoom(room)
}

io.on('connection', (socket) => {
  socket.data.roomCode = null

  socket.on('room:create', (payload = {}, acknowledge) => {
    const name = cleanName(payload.name)
    if (!name) {
      acknowledge?.({ ok: false, error: 'Enter a player name first.' })
      return
    }
    if (socket.data.roomCode) {
      acknowledge?.({ ok: false, error: 'Leave your current room before creating another.' })
      return
    }

    const code = makeRoomCode()
    const room = {
      code,
      hostId: socket.id,
      status: 'waiting',
      roundId: null,
      players: new Map([[socket.id, {
        id: socket.id,
        name,
        ready: false,
        score: null,
        finished: false,
      }]]),
    }
    rooms.set(code, room)
    socket.data.roomCode = code
    socket.join(code)
    acknowledge?.({ ok: true, room: serializeRoom(room) })
    publishRoom(room)
  })

  socket.on('room:join', (payload = {}, acknowledge) => {
    const name = cleanName(payload.name)
    const code = typeof payload.code === 'string' ? payload.code.trim().toUpperCase() : ''
    const room = rooms.get(code)

    if (!name) {
      acknowledge?.({ ok: false, error: 'Enter a player name first.' })
      return
    }
    if (socket.data.roomCode) {
      acknowledge?.({ ok: false, error: 'Leave your current room before joining another.' })
      return
    }
    if (!room || room.status !== 'waiting') {
      acknowledge?.({ ok: false, error: 'That room is unavailable. Check the code and try again.' })
      return
    }
    if (room.players.size >= maxPlayers) {
      acknowledge?.({ ok: false, error: 'That room is full.' })
      return
    }

    room.players.set(socket.id, {
      id: socket.id,
      name,
      ready: false,
      score: null,
      finished: false,
    })
    socket.data.roomCode = code
    socket.join(code)
    acknowledge?.({ ok: true, room: serializeRoom(room) })
    publishRoom(room)
  })

  socket.on('room:ready', (payload = {}, acknowledge) => {
    const room = getRoomFor(socket, acknowledge)
    if (!room) return
    if (room.status !== 'waiting') {
      acknowledge?.({ ok: false, error: 'This room is not accepting ready states.' })
      return
    }

    room.players.get(socket.id).ready = Boolean(payload.ready)
    publishRoom(room)
    acknowledge?.({ ok: true, room: serializeRoom(room) })
  })

  socket.on('room:start', (acknowledge) => {
    const room = getRoomFor(socket, acknowledge)
    if (!room) return
    if (room.hostId !== socket.id) {
      acknowledge?.({ ok: false, error: 'Only the room host can start the race.' })
      return
    }
    if (room.status !== 'waiting' || room.players.size < 2) {
      acknowledge?.({ ok: false, error: 'At least two players are needed to race.' })
      return
    }
    if (![...room.players.values()].every((player) => player.ready)) {
      acknowledge?.({ ok: false, error: 'Everyone must be ready before the race starts.' })
      return
    }

    room.status = 'racing'
    room.roundId = randomUUID()
    for (const player of room.players.values()) {
      player.score = null
      player.finished = false
    }
    const startAt = Date.now() + 2500
    publishRoom(room)
    io.to(room.code).emit('race:start', { roundId: room.roundId, startAt })
    acknowledge?.({ ok: true, room: serializeRoom(room) })
  })

  socket.on('race:finish', (payload = {}, acknowledge) => {
    const room = getRoomFor(socket, acknowledge)
    if (!room) return
    const player = room.players.get(socket.id)
    const score = payload.score
    if (room.status !== 'racing' || player.finished) {
      acknowledge?.({ ok: false, error: 'There is no active run to submit.' })
      return
    }
    if (!Number.isInteger(score) || score < 0 || score > 999) {
      acknowledge?.({ ok: false, error: 'The submitted score is invalid.' })
      return
    }

    player.score = score
    player.finished = true
    if ([...room.players.values()].every((entry) => entry.finished)) {
      room.status = 'results'
    }
    publishRoom(room)
    acknowledge?.({ ok: true, room: serializeRoom(room) })
  })

  socket.on('race:rematch', (acknowledge) => {
    const room = getRoomFor(socket, acknowledge)
    if (!room) return
    if (room.hostId !== socket.id || room.status !== 'results') {
      acknowledge?.({ ok: false, error: 'Only the host can start a rematch after results.' })
      return
    }

    room.status = 'waiting'
    room.roundId = null
    for (const player of room.players.values()) {
      player.ready = false
      player.score = null
      player.finished = false
    }
    publishRoom(room)
    acknowledge?.({ ok: true, room: serializeRoom(room) })
  })

  socket.on('room:leave', (acknowledge) => {
    if (!socket.data.roomCode) {
      acknowledge?.({ ok: true })
      return
    }
    removePlayer(socket)
    acknowledge?.({ ok: true })
  })

  socket.on('disconnect', () => removePlayer(socket))
})

httpServer.listen(port, () => {
  console.log(`Sky/Race Socket.IO server listening on port ${port}`)
})
