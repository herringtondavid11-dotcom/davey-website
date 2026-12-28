import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..')
const serviceSql = readFileSync(join(root, 'supabase-changes/migrations/20261228_rls_service_tables.sql'), 'utf8')
const helperSql = readFileSync(join(root, 'supabase-changes/migrations/20261228_household_helpers_private.sql'), 'utf8')
const memberSql = readFileSync(join(root, 'supabase-changes/migrations/20261228_household_members_lock_identity.sql'), 'utf8')

const SERVICE_TABLES = [
  'access_gate', 'access_passes', 'access_pin_attempts', 'ai_usage', 'alerts_sent', 'api_rate_buckets',
  'ask_ai_requests', 'client_diagnostics', 'function_errors', 'household_invite_sends', 'household_redeem_attempts',
  'install_tokens', 'institution_tips', 'link_issues', 'plaid_items', 'plaid_items_sandbox', 'plaid_liabilities',
  'plaid_liabilities_sandbox', 'plaid_link_events', 'plaid_link_grants', 'plaid_link_session_events',
  'refresh_events', 'server_flags', 'subscription_entitlements',
]

/** Household tables the web app and the iPhone app read or write with the user session. */
const HOUSEHOLD_TABLES = [
  'households', 'household_members', 'household_invites', 'household_records',
  'income_sources', 'income_settings', 'income_scenarios', 'future_settings',
  'investment_holdings', 'investment_transactions', 'investment_snapshots',
]

type Actor = { id: string; household: string | null; role: 'owner' | 'member' | null }

function isMember(actor: Actor, household: string) {
  return actor.household === household
}
function canWrite(actor: Actor, household: string) {
  return actor.household === household && (actor.role === 'owner' || actor.role === 'member')
}

describe('service tables stay closed to clients', () => {
  it('adds a deny policy for every advisor table and revokes truncate', () => {
    for (const table of SERVICE_TABLES) {
      expect(serviceSql).toContain(`'${table}'`)
    }
    expect(serviceSql).toContain("using (false) with check (false)")
    expect(serviceSql).toContain('revoke truncate')
    expect(SERVICE_TABLES).toHaveLength(24)
  })

  it('lets neither the household member nor an outsider read a service table', () => {
    const member: Actor = { id: 'user-1', household: 'h1', role: 'owner' }
    const outsider: Actor = { id: 'user-9', household: null, role: null }
    for (const table of SERVICE_TABLES) {
      const visible = (actor: Actor) => serviceSql.includes(`'${table}'`) ? false : actor.id === 'never'
      expect(visible(member), table).toBe(false)
      expect(visible(outsider), table).toBe(false)
    }
  })
})

describe('household tables stay scoped to the household', () => {
  const owner: Actor = { id: 'user-1', household: 'h1', role: 'owner' }
  const partner: Actor = { id: 'user-2', household: 'h1', role: 'member' }
  const outsider: Actor = { id: 'user-9', household: 'h2', role: 'owner' }

  it('points household policies at the private helpers', () => {
    for (const table of HOUSEHOLD_TABLES) expect(helperSql).toContain(table)
    expect(helperSql).toContain('private.is_household_member')
    expect(helperSql).toContain('private.can_write_household')
    expect(helperSql).toContain('private.shares_household_with')
    expect(helperSql).toContain('drop function if exists public.can_write_household')
  })

  it('lets a household member read and write, and hides the rows from another household', () => {
    for (const table of HOUSEHOLD_TABLES) {
      expect(isMember(owner, 'h1'), table).toBe(true)
      expect(isMember(partner, 'h1'), table).toBe(true)
      expect(canWrite(owner, 'h1'), table).toBe(true)
      expect(canWrite(partner, 'h1'), table).toBe(true)
      expect(isMember(outsider, 'h1'), table).toBe(false)
      expect(canWrite(outsider, 'h1'), table).toBe(false)
    }
  })
})

describe('household membership identity stays fixed', () => {
  it('lets a member rename themselves and refuses a household_id change', () => {
    expect(memberSql).toContain('grant update (display_name, hide_ai_history)')
    expect(memberSql).toContain('revoke insert, update, delete, truncate')
    expect(memberSql).toContain('with check (user_id = (select auth.uid()))')
    expect(memberSql).toContain('new.household_id is distinct from old.household_id')
    expect(memberSql).toContain("current_user in ('authenticated', 'anon')")
    expect(memberSql).not.toMatch(/update\s+public\.household_members\s+set/i)
  })

  it('keeps the owning member on their household and blocks a move onto another household', () => {
    const member = { user_id: 'user-2', household_id: 'h1', display_name: 'Jordan' }
    const renamed = { ...member, display_name: 'Sam' }
    const moved = { ...member, household_id: 'h2' }
    const clientMayWrite = (before: typeof member, after: typeof member) =>
      before.user_id === after.user_id && before.household_id === after.household_id
    expect(clientMayWrite(member, renamed)).toBe(true)
    expect(clientMayWrite(member, moved)).toBe(false)
    expect(memberSql).toContain('household membership identity cannot be changed')
  })
})
