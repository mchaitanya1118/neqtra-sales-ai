import type { BookingSettings } from '../../lib/bookings';
import { Card } from '../ui/Primitives';
import { saveSettings, Switch, useSaveBookings } from './fields';

const MODES: Array<[BookingSettings['agentBooking'], string, string]> = [
  ['OFF', 'Don’t book', 'You book it yourself with the Book meeting button.'],
  [
    'APPROVAL',
    'Prepare it for my approval',
    'You see the time together with the reply. Approving books the meeting and sends the reply.',
  ],
  [
    'AUTO',
    'Book straight away',
    'Only when auto-reply sends by itself and the agent is allowed to. Otherwise it waits for you.',
  ],
];

export function AgentPanel({ settings }: { settings: BookingSettings }) {
  const save = useSaveBookings(saveSettings);
  return (
    <Card className="p-5 space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#111827]">Offer my free times in replies</h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            {settings.enabled
              ? 'Agents only suggest times that are really free.'
              : 'Works once “Let customers book” is on.'}
          </p>
        </div>
        <Switch
          label="Offer my free times in replies"
          checked={settings.offerInReplies}
          disabled={save.isPending}
          onChange={(offerInReplies) => save.mutate({ offerInReplies })}
        />
      </div>
      <fieldset className="space-y-3" disabled={!settings.offerInReplies || save.isPending}>
        <legend className="text-sm font-semibold text-[#111827] mb-2">
          When a customer picks a time
        </legend>
        {MODES.map(([mode, label, text]) => (
          <label key={mode} className="flex items-start gap-2 text-sm text-[#111827]">
            <input
              type="radio"
              name="agent-booking"
              className="mt-1"
              checked={settings.agentBooking === mode}
              onChange={() => save.mutate({ agentBooking: mode })}
            />
            <span>
              {label}
              <span className="block text-xs text-[#6B7280]">{text}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </Card>
  );
}
