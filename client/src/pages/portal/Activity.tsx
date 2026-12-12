import { AuditLogView } from '../../components/AuditLog'
import { PageHeader } from '../../components/ui'

/** An agent's own activity log: changes on their account and listings, both sides of their bookings, money, logins (with IP) and alerts. */
export default function Activity() {
  return (
    <>
      <PageHeader title="Activity log" subtitle="Everything that happened on your account: who changed what (old → new), your bookings and payments, logins with IP address, and every alert sent to you." />
      <AuditLogView endpoint="/activity" />
    </>
  )
}
