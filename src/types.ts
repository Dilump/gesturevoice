import type { Recording } from './motion'

export interface Gesture {
  id: number
  owner: string
  phrase: string
  is_urgent: boolean
  samples: Recording[]
  created_at: string
}

export interface Alert {
  id: number
  owner: string
  phrase: string
  is_urgent: boolean
  created_at: string
  acknowledged_at: string | null
}
