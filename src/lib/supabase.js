import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

export const isSupabaseConfigured = Boolean(supabaseUrl && publishableKey)
export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, publishableKey)
  : null

export function createRealtimeClient() {
  if (!isSupabaseConfigured) {
    throw new Error('Add the Supabase URL and publishable key to .env.local.')
  }
  return createClient(supabaseUrl, publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  })
}

function getClient() {
  if (!supabase) {
    throw new Error('Add the Supabase URL and publishable key to .env.local.')
  }
  return supabase
}

export async function fetchLeaderboard() {
  const { data, error } = await getClient()
    .from('race_results')
    .select('display_name, score, created_at')
    .order('score', { ascending: false })
    .order('created_at', { ascending: true })
    .limit(5)

  if (error) throw new Error(`Could not load leaderboard: ${error.message}`)
  return data
}

export async function submitRaceResult(displayName, score, roundId, roomCode) {
  if (!roundId || !roomCode) {
    throw new Error('Race details were missing, so the result was not saved.')
  }

  const client = getClient()
  const { data: sessionData, error: sessionError } = await client.auth.getSession()
  if (sessionError) throw new Error(`Could not check guest session: ${sessionError.message}`)

  let userId = sessionData.session?.user.id
  if (!userId) {
    const { data, error } = await client.auth.signInAnonymously()
    if (error) throw new Error(`Could not start guest session: ${error.message}`)
    userId = data.user?.id
  }
  if (!userId) throw new Error('Supabase did not return a guest user ID.')

  const { error } = await client.from('race_results').insert({
    user_id: userId,
    round_id: roundId,
    room_code: roomCode,
    display_name: displayName.trim().slice(0, 18) || 'Sky Pilot',
    score,
  })

  if (error) throw new Error(`Could not save race result: ${error.message}`)
}
