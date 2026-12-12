// Admin → All settings → Assistant (1 Dec 2026): one name and picture for MP4's assistant everywhere it answers.
import { PageHeader } from '../../components/ui'
import { AssistantProfileEditor } from '../../components/AssistantProfileEditor'
import { brandName } from '../../lib/brand'

export default function AdminAssistant() {
  return (
    <div className="space-y-4" data-admin-assistant-page>
      <PageHeader title="Assistant" subtitle={`One name and picture for ${brandName()}'s assistant everywhere it answers: the assistant button in the agent portal, the support-chat bot, automatic answers to support tickets and the help bubble on the public website.`} />
      <AssistantProfileEditor />
      <p className="text-sm text-muted">What it answers is set elsewhere: payments rules on Payments & payouts → Settings, help answers and documents on <a href="/admin/knowledge" className="font-semibold text-brand hover:underline">Support help (AI answers)</a>.</p>
    </div>
  )
}
