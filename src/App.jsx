import { useEffect, useRef, useState } from 'react'
import { io } from 'socket.io-client'
import {
  fetchLeaderboard,
  isSupabaseConfigured,
  submitRaceResult,
} from './lib/supabase.js'
import './App.css'

const WIDTH = 760
const HEIGHT = 430
const GROUND_HEIGHT = 54
const BIRD_X = 160
const BIRD_RADIUS = 15
const PIPE_WIDTH = 72
const PIPE_GAP = 154

function createGame() {
  return {
    status: 'ready',
    score: 0,
    birdY: HEIGHT * 0.46,
    velocity: 0,
    pipes: [],
    spawnTime: 0,
    race: false,
    submitted: false,
  }
}

function App() {
  const canvasRef = useRef(null)
  const socketRef = useRef(null)
  const roomRef = useRef(null)
  const playerNameRef = useRef(playerName)
  const gameRef = useRef(createGame())
  const raceStartTimeoutRef = useRef(null)
  const [mode, setMode] = useState('ready')
  const [score, setScore] = useState(0)
  const [playerName, setPlayerName] = useState('Sky Pilot')
  const [roomCodeInput, setRoomCodeInput] = useState('')
  const [room, setRoom] = useState(null)
  const [socketId, setSocketId] = useState(null)
  const [connectionStatus, setConnectionStatus] = useState('offline')
  const [networkMessage, setNetworkMessage] = useState('')
  const [leaderboard, setLeaderboard] = useState([])
  const [leaderboardStatus, setLeaderboardStatus] = useState('loading')
  const [leaderboardMessage, setLeaderboardMessage] = useState('')
  const [best, setBest] = useState(() => {
    try {
      return Number(window.localStorage.getItem('sky-race-best')) || 0
    } catch {
      return 0
    }
  })

  playerNameRef.current = playerName

  useEffect(() => {
    let active = true
    if (!isSupabaseConfigured) {
      setLeaderboardStatus('setup')
      return () => {
        active = false
      }
    }

    fetchLeaderboard()
      .then((results) => {
        if (!active) return
        setLeaderboard(results)
        setLeaderboardStatus(results.length ? 'loaded' : 'empty')
      })
      .catch((error) => {
        if (!active) return
        setLeaderboardMessage(error instanceof Error ? error.message : String(error))
        setLeaderboardStatus('error')
      })

    return () => {
      active = false
    }
  }, [])

  const startGame = (isRace = false, roundId = null) => {
    gameRef.current = {
      ...createGame(),
      status: 'playing',
      race: isRace,
      roundId,
    }
    setScore(0)
    setMode('playing')
  }

  const flap = () => {
    const game = gameRef.current
    if (game.status === 'ready' && !game.race && !roomRef.current) {
      startGame()
      gameRef.current.velocity = -430
      return
    }
    if (game.status === 'playing') game.velocity = -430
    if (game.status === 'over' && !roomRef.current) startGame()
  }

  const getSocket = () => {
    if (socketRef.current) return socketRef.current

    const socket = io(import.meta.env.VITE_SOCKET_URL || 'http://localhost:3001', {
      autoConnect: false,
    })
    socket.on('connect', () => {
      setSocketId(socket.id)
      setConnectionStatus('online')
      setNetworkMessage('')
    })
    socket.on('disconnect', () => {
      setSocketId(null)
      setConnectionStatus('offline')
      if (roomRef.current) {
        roomRef.current = null
        setRoom(null)
        gameRef.current = createGame()
        setMode('ready')
        setNetworkMessage('Connection lost. Join or create a room to play online.')
      }
    })
    socket.on('connect_error', () => {
      setConnectionStatus('offline')
      setNetworkMessage('Could not reach the game server. Is it running?')
    })
    socket.on('room:update', (updatedRoom) => {
      const previousStatus = roomRef.current?.status
      roomRef.current = updatedRoom
      setRoom(updatedRoom)
      if (previousStatus === 'results' && updatedRoom.status === 'waiting') {
        gameRef.current = { ...createGame(), status: 'waiting' }
        setScore(0)
        setMode('ready')
      }
    })
    socket.on('race:start', ({ roundId, startAt }) => {
      if (raceStartTimeoutRef.current) window.clearTimeout(raceStartTimeoutRef.current)
      gameRef.current = { ...createGame(), status: 'ready', race: true, roundId }
      setMode('ready')
      raceStartTimeoutRef.current = window.setTimeout(() => {
        startGame(true, roundId)
      }, Math.max(0, startAt - Date.now()))
    })

    socketRef.current = socket
    setConnectionStatus('connecting')
    socket.connect()
    return socket
  }

  const createRoom = () => {
    setNetworkMessage('')
    getSocket().emit('room:create', { name: playerName }, (response) => {
      if (!response.ok) {
        setNetworkMessage(response.error)
        return
      }
      roomRef.current = response.room
      setRoom(response.room)
      gameRef.current = { ...createGame(), status: 'waiting' }
    })
  }

  const joinRoom = (event) => {
    event.preventDefault()
    setNetworkMessage('')
    getSocket().emit('room:join', {
      name: playerName,
      code: roomCodeInput,
    }, (response) => {
      if (!response.ok) {
        setNetworkMessage(response.error)
        return
      }
      roomRef.current = response.room
      setRoom(response.room)
      gameRef.current = { ...createGame(), status: 'waiting' }
    })
  }

  const leaveRoom = () => {
    socketRef.current?.emit('room:leave')
    roomRef.current = null
    setRoom(null)
    setMode('ready')
    setNetworkMessage('')
    gameRef.current = createGame()
  }

  const changeReadyState = () => {
    const self = room?.players.find((player) => player.id === socketRef.current?.id)
    socketRef.current?.emit('room:ready', { ready: !self?.ready }, (response) => {
      if (!response.ok) setNetworkMessage(response.error)
    })
  }

  const requestRaceStart = () => {
    socketRef.current?.emit('room:start', (response) => {
      if (!response.ok) setNetworkMessage(response.error)
    })
  }

  const requestRematch = () => {
    socketRef.current?.emit('race:rematch', (response) => {
      if (!response.ok) setNetworkMessage(response.error)
    })
  }

  const handleOverlayAction = () => {
    if (!roomRef.current) {
      if (mode === 'ready') flap()
      else startGame()
    } else if (roomRef.current.status === 'results') {
      requestRematch()
    }
  }

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.code === 'Space' || event.code === 'ArrowUp') {
        event.preventDefault()
        flap()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => () => {
    if (raceStartTimeoutRef.current) window.clearTimeout(raceStartTimeoutRef.current)
    socketRef.current?.disconnect()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas.getContext('2d')
    const pixelRatio = window.devicePixelRatio || 1
    canvas.width = WIDTH * pixelRatio
    canvas.height = HEIGHT * pixelRatio
    context.scale(pixelRatio, pixelRatio)

    let frameId
    let previousTime = 0

    const draw = (time) => {
      const delta = Math.min((time - previousTime) / 1000 || 0, 0.04)
      previousTime = time
      const game = gameRef.current

      if (game.status === 'playing') {
        game.velocity += 1350 * delta
        game.birdY += game.velocity * delta
        game.spawnTime += delta

        if (game.spawnTime > 1.55) {
          game.spawnTime = 0
          const minTop = 55
          const maxTop = HEIGHT - GROUND_HEIGHT - PIPE_GAP - 55
          game.pipes.push({
            x: WIDTH + 20,
            top: minTop + Math.random() * (maxTop - minTop),
            counted: false,
          })
        }

        game.pipes.forEach((pipe) => {
          pipe.x -= 225 * delta
          if (!pipe.counted && pipe.x + PIPE_WIDTH < BIRD_X) {
            pipe.counted = true
            game.score += 1
            setScore(game.score)
            setBest((currentBest) => {
              const nextBest = Math.max(currentBest, game.score)
              try {
                window.localStorage.setItem('sky-race-best', String(nextBest))
              } catch {
                // The run remains playable if browser storage is unavailable.
              }
              return nextBest
            })
          }
        })
        game.pipes = game.pipes.filter((pipe) => pipe.x + PIPE_WIDTH > -10)

        const birdLeft = BIRD_X - BIRD_RADIUS
        const birdRight = BIRD_X + BIRD_RADIUS
        const birdTop = game.birdY - BIRD_RADIUS
        const birdBottom = game.birdY + BIRD_RADIUS
        const hitPipe = game.pipes.some((pipe) => {
          const overlapsX = birdRight > pipe.x && birdLeft < pipe.x + PIPE_WIDTH
          const outsideGap = birdTop < pipe.top || birdBottom > pipe.top + PIPE_GAP
          return overlapsX && outsideGap
        })

        if (
          hitPipe ||
          game.birdY - BIRD_RADIUS < 0 ||
          game.birdY + BIRD_RADIUS > HEIGHT - GROUND_HEIGHT
        ) {
          game.status = 'over'
          setMode('over')
          if (game.race && !game.submitted) {
            game.submitted = true
            socketRef.current?.emit('race:finish', { score: game.score }, (response) => {
              if (!response.ok) setNetworkMessage(response.error)
            })
            submitRaceResult(
              playerNameRef.current,
              game.score,
              game.roundId,
              roomRef.current?.code,
            )
              .then(() => fetchLeaderboard())
              .then((results) => {
                setLeaderboard(results)
                setLeaderboardStatus(results.length ? 'loaded' : 'empty')
                setLeaderboardMessage('')
              })
              .catch((error) => {
                setLeaderboardMessage(error instanceof Error ? error.message : String(error))
                setLeaderboardStatus('error')
              })
          }
        }
      }

      drawScene(context, game)
      frameId = window.requestAnimationFrame(draw)
    }

    frameId = window.requestAnimationFrame(draw)
    return () => window.cancelAnimationFrame(frameId)
  }, [])

  const handleCanvasPointerDown = (event) => {
    event.preventDefault()
    flap()
  }

  const isHost = room?.hostId === socketId
  const self = room?.players.find((player) => player.id === socketId)
  const isWaiting = room?.status === 'waiting'
  const isResults = room?.status === 'results'
  const standings = room?.players
    ? [...room.players].sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
    : []

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" aria-label="Sky Race home">
          <span className="brand-mark">S</span>
          <span>SKY<span className="brand-divider">/</span>RACE</span>
        </a>
        <div className="connection-pill">
          <span className={`status-dot ${connectionStatus}`} />
          {room ? `ROOM ${room.code}` : connectionStatus === 'online' ? 'SOCKET ONLINE' : 'SOLO FLIGHT'}
        </div>
      </header>

      <section className="game-layout" aria-label="Sky Race game">
        <div className="play-column">
          <div className="eyebrow"><span>01</span> THE WARM-UP</div>
          <div className="heading-row">
            <div>
              <h1>One bird.<br /><span>Big sky.</span></h1>
              <p className="intro">
                {room ? `Room ${room.code} · ${room.players.length} pilots` : 'Fly solo or invite a friend to race.'}
              </p>
            </div>
            <div className="score-card" aria-live="polite">
              <span className="score-label">YOUR SCORE</span>
              <strong>{score.toString().padStart(2, '0')}</strong>
            </div>
          </div>

          <div className="game-frame">
            <canvas
              ref={canvasRef}
              className="game-canvas"
              onPointerDown={handleCanvasPointerDown}
              aria-label="Flappy Bird game. Press Space, Arrow Up, or click to flap."
            />
            {mode !== 'playing' && (
              <div className="game-overlay">
                <div className="overlay-card">
                  <span className="overlay-icon">{mode === 'over' ? '↻' : room ? '✳' : '↑'}</span>
                  <h2>
                    {room
                      ? isResults
                        ? 'Race complete.'
                        : isWaiting
                          ? 'At the start line.'
                          : mode === 'over'
                            ? 'Run recorded.'
                            : 'Race is starting.'
                      : mode === 'over' ? 'Good flight.' : 'Ready when you are.'}
                  </h2>
                  <p>
                    {room
                      ? isResults
                        ? 'Check the room board for final scores.'
                        : isWaiting
                          ? 'Ready up in the flight room when your crew is here.'
                          : mode === 'over'
                            ? 'Your score is in. Waiting for the other pilots.'
                            : 'Get your wings ready. Your run starts together.'
                      : mode === 'over'
                        ? `You flew through ${score} ${score === 1 ? 'pipe' : 'pipes'}. Give it another go.`
                        : 'Tap, click, or press Space to flap your way through.'}
                  </p>
                  {(!room || (isResults && isHost)) && (
                    <button className="start-button" onClick={handleOverlayAction}>
                      {room ? 'READY FOR A REMATCH' : mode === 'over' ? 'FLY AGAIN' : 'START FLYING'} <span>↗</span>
                    </button>
                  )}
                  {isResults && !isHost && <p className="waiting-host">Waiting for the host to start a rematch.</p>}
                </div>
              </div>
            )}
          </div>
          <div className="game-caption">
            <span><kbd>SPACE</kbd> / <kbd>↑</kbd> FLAP</span>
            <span>BEST RUN <strong>{best.toString().padStart(2, '0')}</strong></span>
          </div>
        </div>

        <aside className="side-column">
          <div className="side-topline"><span>FLIGHT NOTES</span><span>NO. 001</span></div>
          <div className="note-block">
            <span className="note-number">A</span>
            <div>
              <h2>Find your rhythm.</h2>
              <p>One tap, one flap. Thread the gaps and see how far you can fly.</p>
            </div>
          </div>
          <div className="note-block">
            <span className="note-number">B</span>
            <div>
              <h2>Keep an eye out.</h2>
              <p>Your best run stays saved on this device. Can you beat it?</p>
            </div>
          </div>
          <section className="lobby-card" aria-label="Multiplayer race room">
            <div className="lobby-heading">
              <h2>{room ? `Room ${room.code}` : 'Race a friend.'}</h2>
              {room && <button className="text-button" onClick={leaveRoom}>LEAVE</button>}
            </div>
            {!room ? (
              <>
                <label className="field-label" htmlFor="player-name">YOUR CALLSIGN</label>
                <input
                  id="player-name"
                  className="lobby-input"
                  value={playerName}
                  maxLength={18}
                  onChange={(event) => setPlayerName(event.target.value)}
                  placeholder="Sky Pilot"
                />
                <button className="lobby-button" onClick={createRoom}>CREATE A ROOM <span>↗</span></button>
                <form className="join-form" onSubmit={joinRoom}>
                  <label className="field-label" htmlFor="room-code">HAVE A ROOM CODE?</label>
                  <div className="join-row">
                    <input
                      id="room-code"
                      className="lobby-input"
                      value={roomCodeInput}
                      maxLength={5}
                      onChange={(event) => setRoomCodeInput(event.target.value.toUpperCase())}
                      placeholder="ABCDE"
                    />
                    <button className="join-button" type="submit" aria-label="Join room">→</button>
                  </div>
                </form>
              </>
            ) : (
              <>
                <p className="room-invite">Share this code with your pilot:</p>
                <div className="room-code">{room.code}</div>
                <div className="player-list">
                  {room.players.map((player) => (
                    <div className="player-row" key={player.id}>
                      <span className="player-name">
                        <span className="player-dot" />
                        {player.name}{player.isHost ? ' · HOST' : ''}
                      </span>
                      <span className="player-state">
                        {room.status === 'racing'
                          ? player.finished ? `${player.score} PTS` : 'IN FLIGHT'
                          : room.status === 'results'
                            ? `${player.score} PTS`
                            : player.ready ? 'READY' : 'WAITING'}
                      </span>
                    </div>
                  ))}
                </div>
                {isWaiting && (
                  <div className="lobby-actions">
                    <button className="lobby-button secondary" onClick={changeReadyState}>
                      {self?.ready ? 'NOT READY' : 'I’M READY'}
                    </button>
                    {isHost && (
                      <button
                        className="lobby-button"
                        onClick={requestRaceStart}
                        disabled={room.players.length < 2 || !room.players.every((player) => player.ready)}
                      >
                        START RACE <span>↗</span>
                      </button>
                    )}
                  </div>
                )}
                {isResults && (
                  <div className="final-standings">
                    <span className="field-label">FINAL STANDINGS</span>
                    {standings.map((player, index) => (
                      <div className="standing-row" key={player.id}>
                        <span>{String(index + 1).padStart(2, '0')} · {player.name}</span>
                        <strong>{player.score}</strong>
                      </div>
                    ))}
                    {isHost && <button className="lobby-button" onClick={requestRematch}>RACE AGAIN <span>↗</span></button>}
                  </div>
                )}
              </>
            )}
            {networkMessage && <p className="network-message" role="status">{networkMessage}</p>}
            <div className="lobby-footer">
              <span>{connectionStatus.toUpperCase()}</span>
              <span>{room ? `${room.players.length} / 6 PILOTS` : 'UP TO 6 PILOTS'}</span>
            </div>
          </section>
          <section className="leaderboard-card" aria-label="Global leaderboard">
            <div className="leaderboard-heading">
              <h2>High flyers.</h2>
              <span>TOP 05</span>
            </div>
            {leaderboardStatus === 'loading' && <p className="leaderboard-note">Loading scores…</p>}
            {leaderboardStatus === 'setup' && (
              <p className="leaderboard-note">Add Supabase settings to load scores.</p>
            )}
            {leaderboardStatus === 'error' && (
              <p className="leaderboard-note error" role="status">{leaderboardMessage}</p>
            )}
            {leaderboardStatus === 'empty' && (
              <p className="leaderboard-note">No race scores yet. Be the first to fly.</p>
            )}
            {leaderboardStatus === 'loaded' && leaderboard.map((entry, index) => (
              <div className="leaderboard-row" key={`${entry.created_at}-${index}`}>
                <span><span className="rank-number">{String(index + 1).padStart(2, '0')}</span>{entry.display_name}</span>
                <strong>{entry.score}</strong>
              </div>
            ))}
          </section>
          <div className="side-footer">
            <span>BUILT FOR THE JOY OF THE FLIGHT</span>
            <span>© SKY/RACE</span>
          </div>
        </aside>
      </section>
    </main>
  )
}

function drawScene(context, game) {
  const sky = context.createLinearGradient(0, 0, 0, HEIGHT)
  sky.addColorStop(0, '#b8e4de')
  sky.addColorStop(1, '#e8f0ce')
  context.fillStyle = sky
  context.fillRect(0, 0, WIDTH, HEIGHT)

  context.fillStyle = 'rgba(255, 250, 216, 0.8)'
  context.beginPath()
  context.arc(620, 82, 34, 0, Math.PI * 2)
  context.fill()

  drawCloud(context, 95, 92, 0.8)
  drawCloud(context, 410, 145, 0.6)
  drawCloud(context, 680, 214, 0.7)

  context.fillStyle = '#9bceae'
  context.beginPath()
  context.moveTo(0, HEIGHT - GROUND_HEIGHT)
  context.quadraticCurveTo(180, 277, 350, HEIGHT - GROUND_HEIGHT)
  context.quadraticCurveTo(560, 284, WIDTH, HEIGHT - GROUND_HEIGHT)
  context.lineTo(WIDTH, HEIGHT)
  context.lineTo(0, HEIGHT)
  context.fill()

  game.pipes.forEach((pipe) => {
    context.fillStyle = '#438a69'
    context.fillRect(pipe.x, 0, PIPE_WIDTH, pipe.top)
    context.fillRect(pipe.x - 6, pipe.top - 18, PIPE_WIDTH + 12, 18)
    const bottomY = pipe.top + PIPE_GAP
    context.fillRect(pipe.x, bottomY, PIPE_WIDTH, HEIGHT - GROUND_HEIGHT - bottomY)
    context.fillRect(pipe.x - 6, bottomY, PIPE_WIDTH + 12, 18)
    context.fillStyle = 'rgba(255,255,255,0.12)'
    context.fillRect(pipe.x + 9, 0, 7, pipe.top - 18)
  })

  context.fillStyle = '#f6efce'
  context.fillRect(0, HEIGHT - GROUND_HEIGHT, WIDTH, GROUND_HEIGHT)
  context.fillStyle = '#d7c98f'
  context.fillRect(0, HEIGHT - GROUND_HEIGHT, WIDTH, 5)
  context.strokeStyle = '#e6d9aa'
  context.lineWidth = 2
  for (let x = -20; x < WIDTH; x += 38) {
    context.beginPath()
    context.moveTo(x, HEIGHT - 25)
    context.lineTo(x + 15, HEIGHT - 25)
    context.stroke()
  }

  const birdY = game.birdY
  context.save()
  context.translate(BIRD_X, birdY)
  context.rotate(Math.max(-0.45, Math.min(0.65, game.velocity / 700)))
  context.fillStyle = '#f5ad48'
  context.beginPath()
  context.ellipse(0, 0, 19, 15, 0, 0, Math.PI * 2)
  context.fill()
  context.fillStyle = '#f9d879'
  context.beginPath()
  context.ellipse(-4, 5, 9, 6, -0.3, 0, Math.PI * 2)
  context.fill()
  context.fillStyle = '#fffdf0'
  context.beginPath()
  context.arc(8, -5, 5, 0, Math.PI * 2)
  context.fill()
  context.fillStyle = '#243e38'
  context.beginPath()
  context.arc(10, -5, 2, 0, Math.PI * 2)
  context.fill()
  context.fillStyle = '#e8794f'
  context.beginPath()
  context.moveTo(16, 0)
  context.lineTo(27, 4)
  context.lineTo(16, 7)
  context.closePath()
  context.fill()
  context.restore()
}

function drawCloud(context, x, y, scale) {
  context.fillStyle = 'rgba(255, 255, 255, 0.54)'
  context.beginPath()
  context.arc(x, y, 18 * scale, 0, Math.PI * 2)
  context.arc(x + 22 * scale, y - 10 * scale, 23 * scale, 0, Math.PI * 2)
  context.arc(x + 48 * scale, y, 17 * scale, 0, Math.PI * 2)
  context.fill()
}

export default App
