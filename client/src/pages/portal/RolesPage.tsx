// Roles & screen access: the MP4 admin team (/admin/roles) and an agency's staff logins (/app/staff-roles). See components/RolesEditor.tsx.
import { Link } from 'react-router-dom'
import { PageHeader } from '../../components/ui'
import { RolesEditor } from '../../components/RolesEditor'

export function AdminRolesPage() {
  return (
    <div>
      <PageHeader title="Roles & screen access" compact
        subtitle={<>Make your own admin roles: each screen Off, View only or Full. Give them to team members here; add people on <Link to="/admin/team" className="text-brand underline">Admin Team</Link>.</>} />
      <RolesEditor admin />
    </div>
  )
}

export default function StaffRolesPage() {
  return (
    <div>
      <PageHeader title="Staff roles & screen access" compact
        subtitle={<>Make roles for your team (e.g. Ticketing, Accounts, Sales): each screen Off, View only or Full. Add people on <Link to="/app/staff" className="text-brand underline">Staff logins</Link>.</>} />
      <RolesEditor admin={false} />
    </div>
  )
}
