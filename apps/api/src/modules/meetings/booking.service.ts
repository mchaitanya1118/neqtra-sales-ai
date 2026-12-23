import crypto from 'node:crypto';
import {
  prisma,
  type BookingPage,
  type Meeting,
  type MeetingType,
  type Prisma,
} from '@neqtra/database';
import { AppError, ConflictError, slugify, ValidationError } from '@neqtra/shared';
import {
  cancelCalendarEvent,
  changeCalendarPeople,
  createCalendarEvent,
  fetchCalendarBusyTimes,
  getCalendarEvent,
  localDate,
  GoogleCalendarError,
  isTimezone,
  listCalendars,
  moveCalendarEvent,
  zonedToUtc,
} from '@neqtra/integrations';
import { recordActivityEvent } from '../../lib/activity.js';
import { pushContactToConnectedCrms } from '../integrations/crm-sync.service.js';
import { getAccessToken } from '../../lib/integration-auth.js';
import { logger } from '../../lib/logger.js';
import { realtimeBus } from '../../lib/realtime.js';
import { notifyMembers } from '../notifications/notify.js';
import {
  bookingUrl,
  eventDescription,
  findContact,
  isPublicApp,
  sendMeetingDetails,
  type MeetingContact,
} from './details.js';
import {
  DEFAULT_WORKING_HOURS,
  listSlots,
  type DateOverride,
  type WorkingHours,
} from './slots.js';

/** Meetings that hold their time. */
const HOLDING: Prisma.MeetingWhereInput = {
  status: { in: ['PROPOSED', 'CONFIRMED', 'RESCHEDULED'] },
};
const MAX_UPCOMING_PER_GUEST = 3;
const SYNC_EVERY_MS = 60_000;

const slotTaken = () => new ConflictError('That time was just taken. Please pick another one.');

export function findCalendar(workspaceId: string) {
  return prisma.integration.findFirst({
    where: { workspaceId, provider: 'GOOGLE_CALENDAR', status: 'CONNECTED' },
    orderBy: { createdAt: 'desc' },
    select: { id: true, displayName: true, accounts: { select: { accountEmail: true } } },
  });
}

/** The workspace's booking settings, created switched off the first time they are needed. */
export async function getBookingPage(workspaceId: string, timezone?: string): Promise<BookingPage> {
  const existing = await prisma.bookingPage.findUnique({ where: { workspaceId } });
  if (existing) return existing;
  const workspace = await prisma.workspace.findUniqueOrThrow({
    where: { id: workspaceId },
    select: { organizationId: true, timezone: true, organization: { select: { name: true } } },
  });
  await prisma.meetingType.createMany({
    data: [{ workspaceId, slug: 'call', name: 'Intro call' }],
    skipDuplicates: true,
  });
  return prisma.bookingPage.upsert({
    where: { workspaceId },
    update: {},
    create: {
      workspaceId,
      organizationId: workspace.organizationId,
      slug: `${slugify(workspace.organization.name) || 'book'}-${crypto.randomBytes(3).toString('hex')}`,
      timezone: timezone ?? workspace.timezone,
      workingHours: DEFAULT_WORKING_HOURS as Prisma.InputJsonValue,
    },
  });
}

/** The first one is what agents offer. */
export function listMeetingTypes(workspaceId: string, onlyEnabled = false): Promise<MeetingType[]> {
  return prisma.meetingType.findMany({
    where: { workspaceId, ...(onlyEnabled ? { enabled: true } : {}) },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
  });
}

export async function getCalendarChoices(workspaceId: string) {
  const calendar = await findCalendar(workspaceId);
  return calendar ? withCalendar(calendar.id, listCalendars) : [];
}

/** Runs a calendar request and turns its failures into something a person can act on. */
async function withCalendar<T>(
  integrationId: string,
  action: (accessToken: string) => Promise<T>
): Promise<T> {
  try {
    return await action(await getAccessToken(integrationId));
  } catch (err) {
    if (err instanceof AppError) throw err;
    logger.warn({ err, integrationId }, 'Google Calendar request failed');
    const status = err instanceof GoogleCalendarError ? err.status : 0;
    throw new AppError(
      502,
      'CALENDAR_UNAVAILABLE',
      status === 401 || status === 403
        ? 'Google Calendar refused the request. Reconnect it in Integrations and allow everything it asks for.'
        : 'Google Calendar could not be reached. Nothing was changed. Please try again in a moment.'
    );
  }
}

async function getBusyTimes(
  workspaceId: string,
  from: Date,
  to: Date,
  except?: Pick<Meeting, 'id' | 'externalEventId'>
) {
  const [page, workspace, meetings, calendar] = await Promise.all([
    prisma.bookingPage.findUnique({ where: { workspaceId }, select: { extraCalendars: true } }),
    prisma.workspace.findUnique({ where: { id: workspaceId }, select: { organizationId: true } }),
    prisma.meeting.findMany({
      where: {
        workspaceId,
        ...HOLDING,
        startTime: { lt: to },
        endTime: { gt: from },
        ...(except ? { id: { not: except.id } } : {}),
      },
      select: { startTime: true, endTime: true, hostId: true },
    }),
    findCalendar(workspaceId),
  ]);

  const teamSize = workspace
    ? Math.max(
        1,
        await prisma.organizationMember.count({
          where: { organizationId: workspace.organizationId, user: { deletedAt: null } },
        })
      )
    : 1;

  // With multiple teammates, a slot is only busy when ALL teammates are simultaneously booked
  let meetingBusy: Array<{ start: Date; end: Date }>;
  if (teamSize <= 1) {
    meetingBusy = meetings.map((m) => ({ start: m.startTime, end: m.endTime }));
  } else {
    const points: Array<{ t: number; delta: number }> = [];
    for (const m of meetings) {
      points.push({ t: m.startTime.getTime(), delta: 1 });
      points.push({ t: m.endTime.getTime(), delta: -1 });
    }
    points.sort((a, b) => a.t - b.t || a.delta - b.delta);
    meetingBusy = [];
    let active = 0;
    let blockStart: number | null = null;
    for (const p of points) {
      active += p.delta;
      if (active >= teamSize && blockStart === null) {
        blockStart = p.t;
      } else if (active < teamSize && blockStart !== null) {
        if (p.t > blockStart) {
          meetingBusy.push({ start: new Date(blockStart), end: new Date(p.t) });
        }
        blockStart = null;
      }
    }
  }

  const events = calendar
    ? await withCalendar(calendar.id, async (token) => {
        const ids = ['primary', ...(page?.extraCalendars ?? [])];
        return (
          await Promise.all(ids.map((id) => fetchCalendarBusyTimes(token, from, to, id)))
        ).flat();
      })
    : [];
  return [
    ...meetingBusy,
    ...events.filter((e) => !except?.externalEventId || e.eventId !== except.externalEventId),
  ];
}

interface SlotOptions {
  durationMin?: number;
  /** Replaces the general booking hours. */
  workingHours?: WorkingHours | null;
  except?: Pick<Meeting, 'id' | 'externalEventId'>;
}

export const typeOptions = (type: MeetingType): SlotOptions => ({
  durationMin: type.durationMin,
  workingHours: type.workingHours as WorkingHours | null,
});

/** Slots in a period. `except` is the meeting being moved, which mustn't block itself. */
export async function getSlots(
  page: BookingPage,
  from: Date,
  to: Date,
  options: SlotOptions = {}
) {
  const margin = page.bufferMin * 60_000;
  const busy = await getBusyTimes(
    page.workspaceId,
    new Date(from.getTime() - margin),
    new Date(to.getTime() + margin + 24 * 60 * 60_000),
    options.except
  );
  return listSlots({
    from,
    to,
    timezone: page.timezone,
    workingHours: options.workingHours ?? (page.workingHours as WorkingHours),
    overrides: page.dateOverrides as unknown as DateOverride[],
    durationMin: options.durationMin ?? 30,
    bufferMin: page.bufferMin,
    busy,
  });
}

/** Start times a guest may choose: free, with enough notice and not too far ahead. */
export async function getGuestSlots(
  page: BookingPage,
  options: SlotOptions = {}
): Promise<Date[]> {
  const from = new Date(Date.now() + page.minNoticeHours * 60 * 60_000);
  const to = new Date(Date.now() + page.maxDaysAhead * 24 * 60 * 60_000);
  return (await getSlots(page, from, to, options)).filter((s) => s.available).map((s) => s.start);
}

/** Checks and saves under one lock per workspace, so two people can't double-book the same host. */
function reserve<T>(
  workspaceId: string,
  start: Date,
  end: Date,
  save: (tx: Prisma.TransactionClient) => Promise<T>,
  exceptId?: string,
  hostId?: string | null
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`meetings:${workspaceId}`}))`;
    const overlap = await tx.meeting.findFirst({
      where: {
        workspaceId,
        ...HOLDING,
        startTime: { lt: end },
        endTime: { gt: start },
        ...(hostId ? { hostId } : {}),
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (overlap) throw slotTaken();
    return save(tx);
  });
}

async function assertFree(
  workspaceId: string,
  start: Date,
  end: Date,
  except?: Pick<Meeting, 'id' | 'externalEventId'>,
  hostId?: string | null
) {
  const [page, meetings, calendar] = await Promise.all([
    prisma.bookingPage.findUnique({ where: { workspaceId }, select: { extraCalendars: true } }),
    prisma.meeting.findMany({
      where: {
        workspaceId,
        ...HOLDING,
        startTime: { lt: end },
        endTime: { gt: start },
        ...(hostId ? { hostId } : {}),
        ...(except ? { id: { not: except.id } } : {}),
      },
      select: { startTime: true, endTime: true },
    }),
    findCalendar(workspaceId),
  ]);
  const events = calendar
    ? await withCalendar(calendar.id, async (token) => {
        const ids = ['primary', ...(page?.extraCalendars ?? [])];
        return (
          await Promise.all(ids.map((id) => fetchCalendarBusyTimes(token, start, end, id)))
        ).flat();
      })
    : [];
  const busy = [
    ...meetings.map((m) => ({ start: m.startTime, end: m.endTime })),
    ...events.filter((e) => !except?.externalEventId || e.eventId !== except.externalEventId),
  ];
  if (busy.some((b) => b.start < end && b.end > start)) throw slotTaken();
}

export interface BookInput {
  organizationId: string;
  workspaceId: string;
  title: string;
  notes?: string;
  start: Date;
  end: Date;
  timezone: string;
  guest?: { email: string; name?: string; timezone?: string };
  meetingTypeId?: string | null;
  leadId?: string | null;
  conversationId?: string | null;
  idempotencyKey?: string;
  /** The team member who takes it; chosen automatically when left out. */
  hostId?: string | null;
  /** The customer gets the link in the reply that makes this booking. */
  detailsInReply?: boolean;
  /** Null when the guest booked it themselves. */
  actorId: string | null;
}

async function isMember(organizationId: string, userId: string) {
  return (
    (await prisma.organizationMember.count({
      where: { organizationId, userId, user: { deletedAt: null } },
    })) > 0
  );
}

/**
 * Availability-aware teammate assignment:
 * 1. Explicit `hostId` (if free at [start, end]).
 * 2. Preferred host (meetingType.hostId, conversation.assignedToId, lead.ownerId, actorId) ONLY if free.
 * 3. Otherwise, round-robin among all active org teammates who have NO overlapping meeting at [start, end],
 *    picking the available teammate with the fewest upcoming meetings.
 */
async function chooseHost(input: BookInput): Promise<string | null> {
  const { organizationId, workspaceId, guest, start, end } = input;

  const [members, overlapping, upcomingCounts, type, conversation, lead] = await Promise.all([
    prisma.organizationMember.findMany({
      where: { organizationId, user: { deletedAt: null } },
      select: { userId: true, role: true },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.meeting.findMany({
      where: {
        organizationId,
        ...HOLDING,
        hostId: { not: null },
        startTime: { lt: end },
        endTime: { gt: start },
      },
      select: { hostId: true },
    }),
    prisma.meeting.groupBy({
      by: ['hostId'],
      where: {
        organizationId,
        ...HOLDING,
        hostId: { not: null },
        endTime: { gt: new Date() },
      },
      _count: { _all: true },
    }),
    input.meetingTypeId
      ? prisma.meetingType.findUnique({ where: { id: input.meetingTypeId } })
      : null,
    input.conversationId
      ? prisma.conversation.findUnique({ where: { id: input.conversationId } })
      : null,
    prisma.lead.findFirst({
      where: {
        workspaceId,
        deletedAt: null,
        mergedIntoId: null,
        ownerId: { not: null },
        ...(input.leadId
          ? { id: input.leadId }
          : { contact: { email: { equals: guest?.email ?? '', mode: 'insensitive' as const } } }),
      },
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  const memberIds = new Set(members.map((m) => m.userId));
  const busyHosts = new Set(overlapping.map((m) => m.hostId).filter(Boolean) as string[]);

  if (input.hostId) {
    if (!memberIds.has(input.hostId)) {
      throw new ValidationError('That person is not in your team.');
    }
    if (busyHosts.has(input.hostId)) {
      throw slotTaken();
    }
    return input.hostId;
  }

  // Prefer an existing owner/assignee ONLY when they are free at the requested time
  for (const id of [type?.hostId, conversation?.assignedToId, lead?.ownerId, input.actorId]) {
    if (id && memberIds.has(id) && !busyHosts.has(id)) {
      return id;
    }
  }

  // Otherwise assign the available teammate with the fewest upcoming meetings (fair round-robin)
  const loadByHost = new Map<string, number>();
  for (const row of upcomingCounts) {
    if (row.hostId) loadByHost.set(row.hostId, row._count._all);
  }
  const availableMembers = members
    .filter((m) => !busyHosts.has(m.userId))
    .sort((a, b) => (loadByHost.get(a.userId) ?? 0) - (loadByHost.get(b.userId) ?? 0));

  if (availableMembers.length > 0) {
    return availableMembers[0].userId;
  }

  if (members.length > 0) {
    throw slotTaken();
  }
  return null;
}

/** The guest, and the assigned person unless it is their own calendar. */
function calendarPeople(
  calendar: { accounts: Array<{ accountEmail: string | null }> } | null,
  guest: { email: string; name?: string; response?: string | null } | undefined,
  contact: MeetingContact | null
) {
  const taken = [guest?.email, ...(calendar?.accounts.map((a) => a.accountEmail) ?? [])].map((e) =>
    e?.toLowerCase()
  );
  return [
    ...(guest ? [guest] : []),
    ...(contact && !taken.includes(contact.email.toLowerCase())
      ? [{ email: contact.email, name: contact.fullName }]
      : []),
  ];
}

/**
 * Books a time. With a connected calendar the meeting only counts as confirmed once Google has the
 * event; if that fails, nothing is kept. Without a calendar it stays PROPOSED.
 */
export async function bookMeeting(input: BookInput): Promise<Meeting> {
  const { organizationId, workspaceId, start, end, guest } = input;
  const hostId = await chooseHost(input);
  await assertFree(workspaceId, start, end, undefined, hostId);
  const [calendar, contact] = await Promise.all([findCalendar(workspaceId), findContact(hostId)]);
  const manageToken = guest ? crypto.randomBytes(24).toString('base64url') : null;

  let meeting = await reserve(
    workspaceId,
    start,
    end,
    (tx) =>
      tx.meeting.create({
        data: {
          organizationId,
          workspaceId,
          leadId: input.leadId ?? null,
          conversationId: input.conversationId ?? null,
          title: input.title,
          description: input.notes || null,
          status: calendar ? 'PROPOSED' : 'CONFIRMED',
          startTime: start,
          endTime: end,
          timezone: input.timezone,
          guestName: guest?.name ?? null,
          guestEmail: guest?.email ?? null,
          guestTimezone: guest?.timezone ?? null,
          meetingTypeId: input.meetingTypeId ?? null,
          hostId,
          manageToken,
          idempotencyKey: input.idempotencyKey ?? crypto.randomUUID(),
        },
      }),
    undefined,
    hostId
  );

  if (calendar) {
    const eventId = meeting.id.replaceAll('-', '');
    try {
      const event = await withCalendar(calendar.id, (token) =>
        createCalendarEvent(token, {
          eventId,
          title: input.title,
          description: eventDescription(contact, manageToken),
          start,
          end,
          timezone: input.timezone,
          people: calendarPeople(calendar, guest, contact),
        })
      );
      meeting = await prisma.meeting.update({
        where: { id: meeting.id },
        data: {
          status: 'CONFIRMED',
          externalEventId: eventId,
          integrationId: calendar.id,
          meetingUrl: event.meetingUrl,
        },
      });
    } catch (err) {
      // After a timeout Google may have created it anyway
      await withCalendar(calendar.id, (token) => cancelCalendarEvent(token, eventId)).catch(
        () => undefined
      );
      await prisma.meeting.delete({ where: { id: meeting.id } });
      throw err;
    }
  }

  const leadId = meeting.leadId ?? (await linkLead(input));
  if (leadId) {
    meeting = await prisma.meeting.update({ where: { id: meeting.id }, data: { leadId } });
    if (hostId) {
      await prisma.lead.updateMany({
        where: { id: leadId, ownerId: null },
        data: { ownerId: hostId },
      });
    }
    await advanceLead(leadId);
  }
  await announce(meeting, input.actorId, input.actorId ? 'Meeting booked' : 'New booking');
  if (!input.detailsInReply) await sendDetailsIfWanted(meeting, input.actorId);
  if (leadId) {
    void prisma.lead
      .findUnique({ where: { id: leadId }, select: { contactId: true } })
      .then((l) => {
        if (!l?.contactId) return;
        return pushContactToConnectedCrms({
          organizationId: meeting.organizationId,
          workspaceId: meeting.workspaceId,
          contactId: l.contactId,
          note: `Booked meeting: ${meeting.title} (${meeting.startTime.toISOString()})`,
          triggerEvent: 'meeting.booked',
        });
      })
      .catch(() => {});
  }
  return prisma.meeting.findUniqueOrThrow({ where: { id: meeting.id } });
}

async function sendDetailsIfWanted(meeting: Meeting, actorId: string | null, again = false) {
  const page = await prisma.bookingPage.findUnique({
    where: { workspaceId: meeting.workspaceId },
    select: { sendDetails: true },
  });
  // Someone can book by hand before ever opening the settings
  if (page?.sendDetails === false) return;
  await sendMeetingDetails(meeting.id, { actorId, again });
}

/** Gives a meeting to another team member and tells everyone in it. */
export async function assignMeeting(
  meeting: Meeting,
  hostId: string,
  actorId: string
): Promise<Meeting> {
  assertChangeable(meeting);
  if (!(await isMember(meeting.organizationId, hostId))) {
    throw new ValidationError('That person is not in your team.');
  }
  if (hostId === meeting.hostId) return meeting;
  const { externalEventId, integrationId } = meeting;
  if (externalEventId && integrationId) {
    const [calendar, contact] = await Promise.all([
      prisma.integration.findUnique({
        where: { id: integrationId },
        select: { accounts: { select: { accountEmail: true } } },
      }),
      findContact(hostId),
    ]);
    const guest = meeting.guestEmail
      ? {
          email: meeting.guestEmail,
          name: meeting.guestName ?? undefined,
          response: meeting.guestResponse,
        }
      : undefined;
    const changed = await withCalendar(integrationId, (token) =>
      changeCalendarPeople(token, externalEventId, {
        description: eventDescription(contact, meeting.manageToken),
        people: calendarPeople(calendar, guest, contact),
      })
    );
    if (!changed) {
      await markCancelled(meeting, 'Deleted in Google Calendar');
      throw new ConflictError('This meeting was cancelled in the calendar.');
    }
  }
  const updated = await prisma.meeting.update({ where: { id: meeting.id }, data: { hostId } });
  await announce(updated, actorId, 'Meeting assigned');
  await sendDetailsIfWanted(updated, actorId, true);
  return prisma.meeting.findUniqueOrThrow({ where: { id: meeting.id } });
}

export async function rescheduleMeeting(
  meeting: Meeting,
  start: Date,
  end: Date,
  actorId: string | null
): Promise<Meeting> {
  assertChangeable(meeting);
  await assertFree(meeting.workspaceId, start, end, meeting);
  const updated = await reserve(
    meeting.workspaceId,
    start,
    end,
    (tx) =>
      tx.meeting.update({
        where: { id: meeting.id },
        data: { startTime: start, endTime: end, scheduledAt: new Date() },
      }),
    meeting.id
  );
  const { externalEventId, integrationId } = meeting;
  if (externalEventId && integrationId) {
    const restore = () =>
      prisma.meeting.update({
        where: { id: meeting.id },
        data: {
          startTime: meeting.startTime,
          endTime: meeting.endTime,
          scheduledAt: meeting.scheduledAt,
        },
      });
    let moved;
    try {
      moved = await withCalendar(integrationId, (token) =>
        moveCalendarEvent(token, externalEventId, start, end)
      );
    } catch (err) {
      await restore();
      throw err;
    }
    if (!moved) {
      await restore();
      await markCancelled(meeting, 'Deleted in Google Calendar');
      throw new ConflictError('This meeting was cancelled in the calendar. Please book a new time.');
    }
  }
  await announce(updated, actorId, 'Meeting moved');
  return updated;
}

export async function cancelMeeting(meeting: Meeting, actorId: string | null): Promise<Meeting> {
  if (meeting.status === 'CANCELLED') return meeting;
  assertChangeable(meeting);
  const { externalEventId, integrationId } = meeting;
  if (externalEventId && integrationId) {
    await withCalendar(integrationId, (token) => cancelCalendarEvent(token, externalEventId));
  }
  const updated = await prisma.meeting.update({
    where: { id: meeting.id },
    data: { status: 'CANCELLED' },
  });
  await announce(updated, actorId, 'Meeting cancelled');
  return updated;
}

function assertChangeable(meeting: Meeting) {
  if (meeting.status === 'CANCELLED') throw new ConflictError('This meeting was cancelled.');
  if (meeting.endTime <= new Date()) throw new ConflictError('This meeting is already over.');
}

async function markCancelled(meeting: Meeting, reason: string) {
  const updated = await prisma.meeting.update({
    where: { id: meeting.id },
    data: { status: 'CANCELLED' },
  });
  await announce(updated, null, 'Meeting cancelled', reason);
}

export async function assertGuestMayBook(workspaceId: string, email: string) {
  const upcoming = await prisma.meeting.count({
    where: { workspaceId, guestEmail: email, ...HOLDING, endTime: { gt: new Date() } },
  });
  if (upcoming >= MAX_UPCOMING_PER_GUEST) {
    throw new ConflictError('You already have several meetings booked. Please cancel one first.');
  }
}

/** The lead a meeting belongs to. Someone who books by themselves becomes a lead. */
async function linkLead(input: BookInput): Promise<string | null> {
  const { organizationId, workspaceId, guest } = input;
  if (!guest) return null;
  const known = await prisma.contact.findFirst({
    where: { workspaceId, email: { equals: guest.email, mode: 'insensitive' } },
    include: {
      leads: { where: { deletedAt: null, mergedIntoId: null }, orderBy: { createdAt: 'desc' }, take: 1 },
    },
  });
  if (known?.leads[0]) return known.leads[0].id;
  if (input.actorId) return null;

  const contact =
    known ??
    (await prisma.contact.create({
      data: {
        organizationId,
        workspaceId,
        firstName: guest.name || guest.email.split('@')[0],
        email: guest.email,
        source: 'booking_page',
      },
    }));
  const stage = await prisma.pipelineStage.findFirst({
    where: { pipeline: { workspaceId, isDefault: true } },
    orderBy: { position: 'asc' },
  });
  const lead = await prisma.lead.create({
    data: {
      organizationId,
      workspaceId,
      contactId: contact.id,
      stageId: stage?.id ?? null,
      status: stage?.name ?? 'New',
      source: 'booking_page',
    },
  });
  realtimeBus.emit(organizationId, 'lead.created', { leadId: lead.id }, workspaceId);
  return lead.id;
}

/** Moves the lead forward to "Meeting Booked", never backwards. */
async function advanceLead(leadId: string) {
  const lead = await prisma.lead.findUniqueOrThrow({
    where: { id: leadId },
    include: { stage: true },
  });
  if (!lead.stage || lead.stage.isWon || lead.stage.isLost) return;
  const target = await prisma.pipelineStage.findFirst({
    where: {
      pipelineId: lead.stage.pipelineId,
      name: 'Meeting Booked',
      position: { gt: lead.stage.position },
    },
  });
  if (!target) return;
  await prisma.lead.update({
    where: { id: leadId },
    data: { stageId: target.id, status: target.name },
  });
  realtimeBus.emit(
    lead.organizationId,
    'lead.stage_changed',
    { leadId, status: target.name },
    lead.workspaceId
  );
}

/**
 * Records what happened and refreshes open screens. The whole team hears what customers do; what a
 * teammate does only concerns the assigned person.
 */
async function announce(meeting: Meeting, actorId: string | null, what: string, reason?: string) {
  const { organizationId, workspaceId } = meeting;
  const when = new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'full',
    timeStyle: 'short',
    timeZone: meeting.timezone,
  }).format(meeting.startTime);
  const contact = await findContact(meeting.hostId);
  const description = [
    `${when} (${meeting.timezone})`,
    reason,
    contact && `Assigned to ${contact.fullName}`,
  ]
    .filter(Boolean)
    .join('. ');
  realtimeBus.emit(organizationId, 'meeting.updated', { meetingId: meeting.id }, workspaceId);
  await recordActivityEvent({
    organizationId,
    workspaceId,
    actorId,
    leadId: meeting.leadId,
    conversationId: meeting.conversationId,
    eventType: 'MEETING_CREATED',
    title: `${what}: ${meeting.title}`,
    description,
  });
  if (actorId && (!meeting.hostId || meeting.hostId === actorId)) return;
  const guest = [meeting.guestName, meeting.guestEmail].filter(Boolean).join(', ');
  await notifyMembers({
    organizationId,
    workspaceId,
    userIds: actorId ? [meeting.hostId!] : undefined,
    type: 'MEETING',
    title: `${what}: ${meeting.title}`,
    body: [description, guest && `Customer: ${guest}`, meeting.description].filter(Boolean).join('\n'),
    linkUrl: '/app/meetings',
    tag: meeting.id,
  });
}

/** Brings over what was changed in Google Calendar itself: moved, deleted, accepted, declined. */
export async function syncMeetingsFromCalendar(): Promise<void> {
  const meetings = await prisma.meeting.findMany({
    where: {
      status: 'CONFIRMED',
      externalEventId: { not: null },
      endTime: { gt: new Date() },
      integration: { status: 'CONNECTED' },
    },
    orderBy: { startTime: 'asc' },
    take: 200,
  });
  for (const meeting of meetings) {
    try {
      const token = await getAccessToken(meeting.integrationId!);
      const event = await getCalendarEvent(token, meeting.externalEventId!);
      const current = await prisma.meeting.findUnique({ where: { id: meeting.id } });
      // Changed here in the meantime, so what Google said is out of date
      if (current?.updatedAt.getTime() !== meeting.updatedAt.getTime()) continue;
      if (!event) {
        await markCancelled(meeting, 'Deleted in Google Calendar');
        continue;
      }
      const moved =
        event.start.getTime() !== meeting.startTime.getTime() ||
        event.end.getTime() !== meeting.endTime.getTime();
      const guestResponse =
        event.attendees.find((a) => a.email === meeting.guestEmail)?.response ?? null;
      const meetingUrl = event.meetingUrl ?? meeting.meetingUrl;
      if (
        !moved &&
        guestResponse === meeting.guestResponse &&
        meetingUrl === meeting.meetingUrl
      ) {
        continue;
      }
      const updated = await prisma.meeting.update({
        where: { id: meeting.id },
        data: {
          startTime: event.start,
          endTime: event.end,
          guestResponse,
          meetingUrl,
          ...(moved ? { scheduledAt: new Date() } : {}),
        },
      });
      // Google sometimes needs a moment to make the link
      if (!meeting.meetingUrl && meetingUrl) await sendDetailsIfWanted(updated, null);
      if (moved) {
        await announce(updated, null, 'Meeting moved', 'Changed in Google Calendar');
      } else if (guestResponse === 'declined' && meeting.guestResponse !== 'declined') {
        await announce(updated, null, 'Guest declined');
      } else {
        realtimeBus.emit(
          meeting.organizationId,
          'meeting.updated',
          { meetingId: meeting.id },
          meeting.workspaceId
        );
      }
    } catch (err) {
      logger.warn({ err, meetingId: meeting.id }, 'Could not check a meeting in Google Calendar');
    }
  }
}

export function startMeetingSync() {
  const run = () =>
    void syncMeetingsFromCalendar()
      .catch((err) => logger.error({ err }, 'Meeting sync failed'))
      .finally(() => setTimeout(run, SYNC_EVERY_MS));
  setTimeout(run, SYNC_EVERY_MS);
}

/** A booking that goes out together with an agent's reply. */
export interface MeetingProposal {
  typeId: string;
  title: string;
  start: string;
  end: string;
  timezone: string;
}

/** Finds the time a customer agreed to; null when there isn't exactly one. */
type ReadChosenTime = (context: {
  now: string;
  timezone: string;
}) => Promise<{ date: string; time: string; timezone: string | null } | null>;

/**
 * What an agent may say about meetings: real free times only. When the customer already chose one
 * that is free, it returns the booking to make. Null when bookings are off.
 */
export async function getBookingContext(input: {
  workspaceId: string;
  guest: { email: string; name: string };
  /** Left out when the reply can't carry a booking. */
  readChosenTime?: ReadChosenTime;
}): Promise<{ instructions: string; proposal: MeetingProposal | null } | null> {
  const { workspaceId, guest, readChosenTime } = input;
  const page = await prisma.bookingPage.findUnique({ where: { workspaceId } });
  if (!page?.enabled || !page.offerInReplies) return null;
  const [type] = await listMeetingTypes(workspaceId, true);
  if (!type) return null;
  const { timezone } = page;
  const format = (at: Date) =>
    new Intl.DateTimeFormat('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: timezone,
    }).format(at);

  let slots: Date[];
  try {
    slots = await getGuestSlots(page, typeOptions(type));
  } catch (err) {
    // A reply without times is still useful
    logger.warn({ err, workspaceId }, 'Replying without free times');
    return null;
  }
  const booked = await prisma.meeting.findFirst({
    where: {
      workspaceId,
      guestEmail: guest.email.toLowerCase(),
      ...HOLDING,
      endTime: { gt: new Date() },
    },
    orderBy: { startTime: 'asc' },
  });

  let wanted: Date | null = null;
  // Someone with a meeting may want to move it, which is for a person to handle
  if (readChosenTime && page.agentBooking !== 'OFF' && !booked) {
    const now = new Date();
    const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: timezone });
    const clock = new Intl.DateTimeFormat('en-GB', { timeStyle: 'short', timeZone: timezone });
    const choice = await readChosenTime({
      now: `${weekday.format(now)} ${localDate(now, timezone)} ${clock.format(now)}`,
      timezone,
    });
    if (choice && (!choice.timezone || isTimezone(choice.timezone))) {
      const [hours, minutes] = choice.time.split(':').map(Number);
      wanted = zonedToUtc(choice.date, hours * 60 + minutes, choice.timezone ?? timezone);
    }
  }
  if (wanted && slots.some((s) => s.getTime() === wanted.getTime())) {
    const end = new Date(wanted.getTime() + type.durationMin * 60_000);
    return {
      instructions: [
        'MEETINGS:',
        `They chose ${format(wanted)} (${timezone}) for a ${type.durationMin}-minute call, and it is free.`,
        'It is booked together with this reply. Say in one or two sentences that this time works. Repeat the day, time and time zone. The video link and the contact person are added below your message automatically, so never write a link, a name or a placeholder for them. Offer no other times.',
      ].join('\n'),
      proposal: {
        typeId: type.id,
        title: `${type.name}: ${guest.name}`,
        start: wanted.toISOString(),
        end: end.toISOString(),
        timezone,
      },
    };
  }

  // One in the morning and one later, on the next three days that have room
  const days = new Map<string, Date[]>();
  for (const slot of slots) {
    const day = localDate(slot, timezone);
    days.set(day, [...(days.get(day) ?? []), slot]);
  }
  const offer = [...days.values()]
    .slice(0, 3)
    .flatMap((d) => [...new Set([d[0], d[Math.floor(d.length / 2)]])]);

  const instructions = [
    'MEETINGS:',
    booked
      ? `This person already has a meeting booked: ${format(booked.startTime)} (${timezone}).`
      : '',
    wanted ? `They asked for ${format(wanted)}, but that time is not available. Say so.` : '',
    offer.length
      ? `If they want to talk, offer a ${type.durationMin}-minute call at two or three of these free times, time zone ${timezone}: ${offer.map(format).join('; ')}.`
      : 'There are no free times right now, so do not suggest any.',
    isPublicApp ? `They can also choose a time themselves: ${bookingUrl(page.slug)}` : '',
    'Never suggest another time. You cannot book: if they choose a time, say a colleague will send the calendar invitation, and do not call it booked or confirmed.',
  ];
  return { instructions: instructions.filter(Boolean).join('\n'), proposal: null };
}

/** Whether a reply with this booking may go out without a person looking at it. */
export async function mayBookUnattended(workspaceId: string): Promise<boolean> {
  const page = await prisma.bookingPage.findUnique({ where: { workspaceId } });
  return Boolean(page?.enabled && page.agentBooking === 'AUTO');
}

export const describeProposal = ({ title, start, timezone }: MeetingProposal) =>
  `${title}, ${new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: timezone,
  }).format(new Date(start))} (${timezone})`;

/** Makes the booking that belongs to a reply. Safe to repeat when sending the reply failed. */
export async function bookProposal(input: {
  proposal: MeetingProposal;
  conversation: {
    id: string;
    organizationId: string;
    workspaceId: string;
    contact: { email: string; firstName: string; lastName: string | null };
  };
  idempotencyKey: string;
  actorId: string | null;
}): Promise<Meeting> {
  const { proposal, conversation, idempotencyKey, actorId } = input;
  const existing = await prisma.meeting.findUnique({ where: { idempotencyKey } });
  if (existing && existing.status !== 'CANCELLED') return existing;
  const start = new Date(proposal.start);
  if (start <= new Date()) throw new ConflictError('The chosen time has already passed.');
  const type = await prisma.meetingType.findUnique({ where: { id: proposal.typeId } });
  const { contact } = conversation;
  return bookMeeting({
    organizationId: conversation.organizationId,
    workspaceId: conversation.workspaceId,
    title: proposal.title,
    start,
    end: new Date(proposal.end),
    timezone: proposal.timezone,
    guest: {
      email: contact.email.toLowerCase(),
      name: `${contact.firstName} ${contact.lastName ?? ''}`.trim(),
    },
    meetingTypeId: type?.id,
    detailsInReply: true,
    conversationId: conversation.id,
    idempotencyKey: existing ? undefined : idempotencyKey,
    actorId,
  });
}
