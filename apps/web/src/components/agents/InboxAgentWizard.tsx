import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Copy,
  Filter,
  Globe,
  Link2,
  Mail,
  Plus,
  Send,
  Sparkles,
  Workflow,
  X,
} from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useToastStore } from '../../store/toast';
import { Button } from '../ui/Button';
import { ProviderBrandIcon } from './ProviderIcons';

export interface WizardAgentInput {
  id?: string;
  name?: string;
  description?: string | null;
  executionMode?: 'SUGGEST_ONLY' | 'APPROVAL_REQUIRED' | 'AUTONOMOUS';
  configuration?: {
    businessPurpose?: string | null;
    systemInstructions?: string;
    communicationStyle?: string;
    supportedLanguages?: string[];
    connectedChannels?: string[];
    scopeType?: 'WORKSPACE' | 'TRIGGER_KEYWORDS' | 'SENDERS';
    triggerKeywords?: string[];
    keywordMatchMode?: 'any' | 'all' | string;
    senderEmails?: string[];
    priority?: number;
    workingHours?: Record<string, unknown> | null;
    automationRules?: Record<string, unknown> | null;
    escalationRules?: Record<string, unknown> | null;
    approvalSettings?: Record<string, unknown> | null;
  } | null;
}

interface InboxAgentWizardProps {
  open: boolean;
  onClose: () => void;
  editingAgent?: WizardAgentInput | null;
  initialStep?: number;
  onCompleted?: (agentId: string) => void;
}

interface ResourceItem {
  type: string;
  title: string;
  url: string;
}

const STEPS = [
  { id: 1, label: 'Basics', title: 'Set up your Inbox Agent', subtitle: 'Configure the basic settings for your inbox agent' },
  { id: 2, label: 'Inbound', title: 'Inbound email', subtitle: 'Connect a direct mailbox, cold email sequencer, or LinkedIn tool' },
  { id: 3, label: 'Response', title: 'Response configuration', subtitle: 'Configure how your AI assistant responds to emails' },
  { id: 4, label: 'Calendar', title: 'Calendar integration', subtitle: 'Connect a calendar and configure availability for meeting scheduling.' },
  { id: 5, label: 'Workflows', title: 'Workflows', subtitle: 'Optional. Connect this agent to workflows that should run for its leads, or continue without one.' },
  { id: 6, label: 'Approvals', title: 'Approvals', subtitle: 'Choose which replies go out on their own and which wait for a person, and where you hear about them. Then launch the agent.' },
] as const;

const COLD_EMAIL_PROVIDERS = [
  { id: 'smartlead', name: 'Smartlead', sub: 'Connect via Smartlead API', color: 'bg-indigo-100 text-indigo-700' },
  { id: 'instantly', name: 'Instantly', sub: 'Connect via Instantly API', color: 'bg-blue-100 text-blue-700' },
  { id: 'emailbison', name: 'EmailBison', sub: 'Connect via EmailBison API', color: 'bg-sky-100 text-sky-700' },
  { id: 'manyreach', name: 'ManyReach', sub: 'Connect via ManyReach API', color: 'bg-zinc-900 text-white' },
  { id: 'reachinbox', name: 'ReachInbox', sub: 'Connect via ReachInbox API', color: 'bg-neutral-100 text-neutral-900' },
  { id: 'plusvibe', name: 'PlusVibe', sub: 'Connect via PlusVibe API', color: 'bg-rose-100 text-rose-700' },
  { id: 'sendkit', name: 'SendKit', sub: 'Connect via SendKit API', color: 'bg-blue-50 text-blue-600' },
];

const LINKEDIN_PROVIDERS = [
  { id: 'heyreach', name: 'HeyReach', sub: 'Connect via HeyReach API' },
  { id: 'prosp', name: 'Prosp', sub: 'Connect via Prosp API' },
  { id: 'salesrobot', name: 'SalesRobot', sub: 'Connect via SalesRobot API' },
  { id: 'aimfox', name: 'AimFox', sub: 'Connect via AimFox API' },
  { id: 'gelee', name: 'Gelee', sub: 'Connect via Gelee API' },
  { id: 'getsales', name: 'GetSales', sub: 'Connect via GetSales API' },
  { id: 'reactin', name: 'ReactIn', sub: 'Connect via ReactIn unified inbox API' },
  { id: 'expandi', name: 'Expandi', sub: 'Connect via Expandi API (key + secret)' },
];

const DEFAULT_TAGS = [
  { id: 'Interested', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  { id: 'Meeting request', tone: 'bg-sky-50 text-sky-700 border-sky-200' },
  { id: 'Information request', tone: 'bg-violet-50 text-violet-700 border-violet-200' },
  { id: 'Referral', tone: 'bg-amber-50 text-amber-700 border-amber-200' },
  { id: 'Not interested', tone: 'bg-zinc-100 text-zinc-700 border-zinc-200' },
  { id: 'Do not contact', tone: 'bg-rose-50 text-rose-700 border-rose-200' },
  { id: 'Unsubscribe', tone: 'bg-red-50 text-red-700 border-red-200' },
];

const APPROVAL_CATEGORIES = [
  { key: 'INTERESTED', label: 'Interested', desc: 'Positive and interested responses', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  { key: 'MEETING_REQUEST', label: 'Meeting request', desc: 'Requests to schedule a call', tone: 'bg-sky-50 text-sky-700 border-sky-200' },
  { key: 'QUESTION', label: 'Information request', desc: 'Questions about your product/service', tone: 'bg-violet-50 text-violet-700 border-violet-200' },
  { key: 'REFERRAL', label: 'Referral', desc: 'Referral requests or introductions', tone: 'bg-amber-50 text-amber-700 border-amber-200' },
  { key: 'UNCATEGORIZED', label: 'Uncategorized', desc: "Responses that don't fit other categories. Keep on Needs approval: the agent is guessing here.", tone: 'bg-zinc-100 text-zinc-700 border-zinc-200' },
] as const;

const CALENDAR_PROVIDERS = [
  { id: 'GOOGLE_CALENDAR', name: 'Google Calendar', sub: 'Google account' },
  { id: 'OUTLOOK_CALENDAR', name: 'Outlook Calendar', sub: 'Microsoft account' },
  { id: 'CALENDLY', name: 'Calendly', sub: 'OAuth' },
  { id: 'CALCOM', name: 'Cal.com', sub: 'OAuth or API key' },
  { id: 'ICLOSED', name: 'iClosed', sub: 'OAuth or API key' },
  { id: 'HUBSPOT', name: 'HubSpot Meetings', sub: 'OAuth' },
  { id: 'GOHIGHLEVEL', name: 'GoHighLevel', sub: 'OAuth' },
];

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
        checked ? 'bg-emerald-500' : 'bg-zinc-200'
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

export function InboxAgentWizard({ open, onClose, editingAgent, initialStep = 1, onCompleted }: InboxAgentWizardProps) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const pushToast = useToastStore((s) => s.push);

  const [step, setStep] = useState<number>(1);
  const [savedAt, setSavedAt] = useState<number>(Date.now());
  const [secondsAgo, setSecondsAgo] = useState<number>(0);

  // Step 1 — Basics
  const [name, setName] = useState('');
  const [replyLanguage, setReplyLanguage] = useState('English');
  const [salesStyle, setSalesStyle] = useState('B2B professional');
  const [mainObjective, setMainObjective] = useState('Schedule meetings');
  const [companyWebsite, setCompanyWebsite] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [companyDoes, setCompanyDoes] = useState('');
  const [companySells, setCompanySells] = useState('');
  const [resourceType, setResourceType] = useState('Case study');
  const [resourceTitle, setResourceTitle] = useState('');
  const [resourceUrl, setResourceUrl] = useState('');
  const [resources, setResources] = useState<ResourceItem[]>([]);
  const [faqText, setFaqText] = useState('');

  // Step 2 — Inbound & Routing Scope
  const [inboundPath, setInboundPath] = useState<'direct_mailbox' | 'cold_email' | 'linkedin'>('direct_mailbox');
  const [selectedTool, setSelectedTool] = useState<string>('');
  const [toolApiKey, setToolApiKey] = useState<string>('');
  const [outreachWebhook, setOutreachWebhook] = useState<{
    provider: string;
    webhookUrl: string;
    webhookSecret: string;
    webhookUrlWithSecret: string;
  } | null>(null);
  const [linkedMailboxIds, setLinkedMailboxIds] = useState<string[]>([]);
  const [scopeType, setScopeType] = useState<'WORKSPACE' | 'TRIGGER_KEYWORDS' | 'SENDERS'>('WORKSPACE');
  const [senderInput, setSenderInput] = useState('');
  const [senderEmails, setSenderEmails] = useState<string[]>([]);
  const [priority, setPriority] = useState<number>(100);

  // Step 3 — Response
  const [keywordInput, setKeywordInput] = useState('');
  const [keywords, setKeywords] = useState<string[]>([]);
  const [keywordMatch, setKeywordMatch] = useState<'any' | 'all'>('any');
  const [stopInput, setStopInput] = useState('');
  const [stopAddresses, setStopAddresses] = useState<string[]>([]);
  const [replyLogic, setReplyLogic] = useState<'only_positive' | 'all' | 'first_positive'>('only_positive');
  const [selectedTags, setSelectedTags] = useState<string[]>(DEFAULT_TAGS.map((t) => t.id));
  const [openBehaviour, setOpenBehaviour] = useState<string | null>(null);
  const [smartFollowUp, setSmartFollowUp] = useState(false);
  const [followUpCount, setFollowUpCount] = useState(2);
  const [followUpDays, setFollowUpDays] = useState(3);
  const [customInstructionsEnabled, setCustomInstructionsEnabled] = useState(false);
  const [customInstructions, setCustomInstructions] = useState('');
  const [replyDelayEnabled, setReplyDelayEnabled] = useState(false);
  const [replyDelayMin, setReplyDelayMin] = useState(2);
  const [replyDelayMax, setReplyDelayMax] = useState(5);
  const [workingHoursOnly, setWorkingHoursOnly] = useState(false);
  const [qualifyLeads, setQualifyLeads] = useState(false);

  // Step 4 — Calendar
  const [calendarMode, setCalendarMode] = useState<'single' | 'round_robin'>('round_robin');
  const [suggestTimeSlots, setSuggestTimeSlots] = useState(true);
  const [slotsToOffer, setSlotsToOffer] = useState(3);
  const [leadTimezone, setLeadTimezone] = useState('');
  const [inviteGuests, setInviteGuests] = useState('');
  const [emailBookedCalendar, setEmailBookedCalendar] = useState(true);
  const [bookingAlertRecipients, setBookingAlertRecipients] = useState('');
  const [videoCallLink, setVideoCallLink] = useState('');
  const [bookingLinkOverride, setBookingLinkOverride] = useState('');
  const [openMeetingRow, setOpenMeetingRow] = useState<string | null>(null);

  // Step 5 — Workflows
  const [linkedWorkflowIds, setLinkedWorkflowIds] = useState<string[]>([]);

  // Step 6 — Approvals
  const [approveEverything, setApproveEverything] = useState(false);
  const [categoryModes, setCategoryModes] = useState<Record<string, 'auto_send' | 'needs_approval'>>({
    INTERESTED: 'auto_send',
    MEETING_REQUEST: 'auto_send',
    QUESTION: 'needs_approval',
    REFERRAL: 'needs_approval',
    UNCATEGORIZED: 'needs_approval',
  });
  const [notifyEmails, setNotifyEmails] = useState('');
  const [slackWebhookUrl, setSlackWebhookUrl] = useState('');
  const [openNotifRow, setOpenNotifRow] = useState<string | null>(null);

  // Hydrate when opening or editing an existing agent
  useEffect(() => {
    if (!open) return;
    setStep(initialStep);
    setSavedAt(Date.now());
    if (!editingAgent) {
      setName('');
      setReplyLanguage('English');
      setSalesStyle('B2B professional');
      setMainObjective('Schedule meetings');
      setCompanyWebsite('');
      setCompanyName('');
      setCompanyDoes('');
      setCompanySells('');
      setResources([]);
      setFaqText('');
      setInboundPath('direct_mailbox');
      setSelectedTool('');
      setToolApiKey('');
      setOutreachWebhook(null);
      setLinkedMailboxIds([]);
      setScopeType('WORKSPACE');
      setSenderInput('');
      setSenderEmails([]);
      setPriority(100);
      setKeywords([]);
      setKeywordMatch('any');
      setStopAddresses([]);
      setReplyLogic('only_positive');
      setSelectedTags(DEFAULT_TAGS.map((t) => t.id));
      setSmartFollowUp(false);
      setCustomInstructionsEnabled(false);
      setCustomInstructions('');
      setReplyDelayEnabled(false);
      setWorkingHoursOnly(false);
      setQualifyLeads(false);
      setCalendarMode('round_robin');
      setSuggestTimeSlots(true);
      setSlotsToOffer(3);
      setLeadTimezone('');
      setInviteGuests('');
      setEmailBookedCalendar(true);
      setBookingAlertRecipients('');
      setVideoCallLink('');
      setBookingLinkOverride('');
      setLinkedWorkflowIds([]);
      setApproveEverything(false);
      setCategoryModes({
        INTERESTED: 'auto_send',
        MEETING_REQUEST: 'auto_send',
        QUESTION: 'needs_approval',
        REFERRAL: 'needs_approval',
        UNCATEGORIZED: 'needs_approval',
      });
      setNotifyEmails('');
      setSlackWebhookUrl('');
      return;
    }

    const cfg = editingAgent.configuration;
    const auto = (cfg?.automationRules ?? {}) as Record<string, any>;
    const esc = (cfg?.escalationRules ?? {}) as Record<string, any>;
    const appr = (cfg?.approvalSettings ?? {}) as Record<string, any>;

    setName(editingAgent.name ?? '');
    setReplyLanguage(auto.replyLanguage ?? 'English');
    setSalesStyle(auto.salesStyle ?? 'B2B professional');
    setMainObjective(auto.mainObjective ?? 'Schedule meetings');
    setCompanyWebsite(auto.company?.website ?? '');
    setCompanyName(auto.company?.name ?? '');
    setCompanyDoes(auto.company?.does ?? '');
    setCompanySells(auto.company?.sells ?? '');
    setResources(Array.isArray(auto.knowledgeResources) ? auto.knowledgeResources : []);
    setFaqText(auto.faqText ?? '');
    setInboundPath(auto.inbound?.path ?? 'direct_mailbox');
    setSelectedTool(auto.inbound?.provider ?? '');
    setLinkedMailboxIds(Array.isArray(auto.inbound?.mailboxIds) ? auto.inbound.mailboxIds : []);
    const hydratedScope = cfg?.scopeType ?? auto.scopeType ?? 'WORKSPACE';
    setScopeType(
      hydratedScope === 'SENDERS' || hydratedScope === 'TRIGGER_KEYWORDS' ? hydratedScope : 'WORKSPACE'
    );
    setSenderEmails(
      Array.isArray(cfg?.senderEmails) && cfg.senderEmails.length > 0
        ? cfg.senderEmails
        : Array.isArray(auto.senderEmails)
          ? auto.senderEmails
          : []
    );
    setPriority(typeof cfg?.priority === 'number' ? cfg.priority : 100);
    setKeywords(
      Array.isArray(cfg?.triggerKeywords) && cfg.triggerKeywords.length > 0
        ? cfg.triggerKeywords
        : Array.isArray(auto.triggerKeywords)
          ? auto.triggerKeywords
          : []
    );
    setKeywordMatch((cfg?.keywordMatchMode ?? auto.keywordMatch) === 'all' ? 'all' : 'any');
    setStopAddresses(Array.isArray(esc.stopAddresses) ? esc.stopAddresses : []);
    setReplyLogic(auto.replyLogic ?? 'only_positive');
    setSelectedTags(Array.isArray(auto.tags) ? auto.tags : DEFAULT_TAGS.map((t) => t.id));
    setSmartFollowUp(Boolean(auto.behaviour?.smartFollowUp));
    setCustomInstructionsEnabled(Boolean(auto.behaviour?.customInstructionsEnabled));
    setCustomInstructions(auto.behaviour?.customInstructions ?? '');
    setReplyDelayEnabled(Boolean(auto.behaviour?.replyDelayEnabled));
    setWorkingHoursOnly(Boolean(cfg?.workingHours && (cfg.workingHours as any).enabled));
    setQualifyLeads(Boolean(auto.behaviour?.qualifyLeads));
    setCalendarMode(auto.calendar?.mode ?? 'round_robin');
    setSuggestTimeSlots(auto.calendar?.suggestTimeSlots !== false);
    setSlotsToOffer(Number(auto.calendar?.slotsToOffer ?? 3));
    setLeadTimezone(auto.calendar?.leadTimezone ?? '');
    setInviteGuests(auto.calendar?.inviteGuests ?? '');
    setEmailBookedCalendar(auto.calendar?.emailBookedCalendar !== false);
    setBookingAlertRecipients(auto.calendar?.bookingAlertRecipients ?? '');
    setVideoCallLink(auto.calendar?.videoCallLink ?? '');
    setBookingLinkOverride(auto.calendar?.bookingLinkOverride ?? '');
    setLinkedWorkflowIds(Array.isArray(auto.workflowIds) ? auto.workflowIds : []);
    setApproveEverything(
      appr.approveEverything !== undefined
        ? Boolean(appr.approveEverything)
        : editingAgent.executionMode !== 'AUTONOMOUS'
    );
    if (appr.categories) {
      setCategoryModes((prev) => ({ ...prev, ...appr.categories }));
    }
    setNotifyEmails(appr.notifications?.email ?? '');
    setSlackWebhookUrl(appr.notifications?.slackWebhookUrl ?? '');
  }, [open, editingAgent]);

  // Live "Auto-saved X seconds ago" ticker
  useEffect(() => {
    if (!open) return;
    const t = window.setInterval(() => {
      setSecondsAgo(Math.max(0, Math.floor((Date.now() - savedAt) / 1000)));
    }, 1000);
    return () => window.clearInterval(t);
  }, [open, savedAt]);

  // Close on Escape key
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const touchSaved = () => {
    setSavedAt(Date.now());
    setSecondsAgo(0);
  };

  const crmStatusQuery = useQuery({
    queryKey: ['wizard-crm-status'],
    queryFn: () =>
      api.get<{
        connected: boolean;
        syncedContacts: number;
        crms: Array<{ id: string; provider: string; displayName: string }>;
      }>('/integrations/crm/status'),
    enabled: open,
  });

  const integrationsQuery = useQuery({
    queryKey: ['wizard-integrations'],
    queryFn: () =>
      api.get<Array<{ id: string; provider: string; displayName: string; status: string }>>('/integrations'),
    enabled: open,
  });

  const workflowsQuery = useQuery({
    queryKey: ['wizard-workflows'],
    queryFn: () =>
      api.get<Array<{ id: string; name: string; status: string; triggerType?: string }>>('/workflows'),
    enabled: open,
  });

  const provisionOutreachWebhookMut = useMutation({
    mutationFn: () =>
      api.post<{
        integrationId: string;
        provider: string;
        channel: string;
        webhookUrl: string;
        webhookSecret: string;
        webhookUrlWithSecret: string;
      }>('/integrations/outreach-webhook', {
        provider: selectedTool,
        apiKey: toolApiKey.trim() || undefined,
      }),
    onSuccess: (data) => {
      setOutreachWebhook({
        provider: data.provider,
        webhookUrl: data.webhookUrl,
        webhookSecret: data.webhookSecret,
        webhookUrlWithSecret: data.webhookUrlWithSecret,
      });
      setToolApiKey('');
      touchSaved();
      pushToast({
        title: `${data.provider} inbound webhook ready`,
        description: 'Copy the Webhook URL below into your outreach tool.',
        variant: 'success',
      });
    },
    onError: (err) =>
      pushToast({
        title: 'Could not provision webhook',
        description: err instanceof ApiClientError ? err.message : 'Please try again.',
        variant: 'error',
      }),
  });

  const testSlackMut = useMutation({
    mutationFn: () =>
      api.post<{ posted: boolean }>('/notifications/test-slack', {
        webhookUrl: slackWebhookUrl.trim() || undefined,
      }),
    onSuccess: () => {
      pushToast({ title: 'Test Slack alert delivered!', variant: 'success' });
    },
    onError: (err) =>
      pushToast({
        title: 'Slack test failed',
        description: err instanceof ApiClientError ? err.message : 'Check your Slack webhook URL or integration.',
        variant: 'error',
      }),
  });

  const fillWebsiteMut = useMutation({
    mutationFn: () =>
      api.post<{ companyName: string; whatCompanyDoes: string; whatYouSell: string }>(
        '/ai/fill-from-website',
        { url: companyWebsite.trim() }
      ),
    onSuccess: (data) => {
      if (data.companyName) setCompanyName(data.companyName);
      if (data.whatCompanyDoes) setCompanyDoes(data.whatCompanyDoes);
      if (data.whatYouSell) setCompanySells(data.whatYouSell);
      touchSaved();
      pushToast({ title: 'Filled company info from website', variant: 'success' });
    },
    onError: (err) =>
      pushToast({
        title: 'Could not read website',
        description: err instanceof ApiClientError ? err.message : 'Check the https:// URL and try again.',
        variant: 'error',
      }),
  });

  const autoSendCount = useMemo(
    () =>
      approveEverything
        ? 0
        : Object.values(categoryModes).filter((v) => v === 'auto_send').length,
    [approveEverything, categoryModes]
  );

  const launchMutation = useMutation({
    mutationFn: async () => {
      const hasAnyAutoSend = !approveEverything && autoSendCount > 0;
      const executionMode = hasAnyAutoSend ? 'AUTONOMOUS' : 'APPROVAL_REQUIRED';
      const styleMap: Record<string, string> = {
        'B2B professional': 'professional',
        'Friendly & consultative': 'friendly',
        'Concise & direct': 'concise',
        Persuasive: 'persuasive',
        'Formal executive': 'formal',
      };
      const compiledInstructions = [
        `You are ${name.trim() || 'Neqtra Inbox Agent'}, an AI sales specialist for ${companyName.trim() || 'our company'}.`,
        companyDoes.trim() ? `About us: ${companyDoes.trim()}` : '',
        companySells.trim() ? `Offer: ${companySells.trim()}` : '',
        `Main objective: ${mainObjective}. Style: ${salesStyle}. Reply language: ${replyLanguage}.`,
        customInstructionsEnabled && customInstructions.trim()
          ? `Additional instructions: ${customInstructions.trim()}`
          : '',
      ]
        .filter(Boolean)
        .join('\n');

      const payload = {
        name: name.trim() || 'Inbox Sales Agent',
        description: companyDoes.trim().slice(0, 480) || `${mainObjective} (${salesStyle})`,
        type: 'SALES_REPLY' as const,
        executionMode,
        businessPurpose: mainObjective,
        systemInstructions: compiledInstructions.length >= 10 ? compiledInstructions : `${compiledInstructions} Help prospects professionally.`,
        communicationStyle: styleMap[salesStyle] ?? 'professional',
        tone: styleMap[salesStyle] ?? 'professional',
        supportedLanguages: [replyLanguage === 'English' ? 'en' : replyLanguage.toLowerCase().slice(0, 2)],
        connectedChannels: inboundPath === 'linkedin' ? ['linkedin', 'email'] : ['email'],
        scopeType,
        triggerKeywords: keywords,
        keywordMatchMode: keywordMatch,
        senderEmails,
        priority: Number.isFinite(priority) ? Math.max(1, Math.min(1000, Math.round(priority))) : 100,
        workingHours: workingHoursOnly ? { enabled: true, startHour: 9, endHour: 18 } : { enabled: false },
        automationRules: {
          scopeType,
          senderEmails,
          replyLanguage,
          salesStyle,
          mainObjective,
          company: {
            website: companyWebsite.trim(),
            name: companyName.trim(),
            does: companyDoes.trim(),
            sells: companySells.trim(),
          },
          knowledgeResources: resources,
          faqText,
          inbound: { path: inboundPath, provider: selectedTool || null, mailboxIds: linkedMailboxIds },
          triggerKeywords: keywords,
          keywordMatch,
          replyLogic,
          tags: selectedTags,
          behaviour: {
            smartFollowUp,
            followUpCount,
            followUpDays,
            customInstructionsEnabled,
            customInstructions,
            replyDelayEnabled,
            replyDelayMin,
            replyDelayMax,
            qualifyLeads,
          },
          calendar: {
            mode: calendarMode,
            suggestTimeSlots,
            slotsToOffer,
            leadTimezone: leadTimezone || null,
            inviteGuests,
            emailBookedCalendar,
            bookingAlertRecipients,
            videoCallLink,
            bookingLinkOverride,
          },
          workflowIds: linkedWorkflowIds,
        },
        escalationRules: {
          stopAddresses,
        },
        approvalSettings: {
          approveEverything,
          categories: categoryModes,
          notifications: {
            email: notifyEmails.trim(),
            slackWebhookUrl: slackWebhookUrl.trim(),
          },
        },
        allowlistedTools: hasAnyAutoSend
          ? ['get_lead_details', 'search_knowledge', 'add_lead_note', 'send_email', 'book_meeting']
          : ['get_lead_details', 'search_knowledge', 'add_lead_note'],
      };

      const saved = editingAgent?.id
        ? await api.patch<{ id: string }>(`/ai/agents/${editingAgent.id}`, payload)
        : await api.post<{ id: string }>('/ai/agents', payload);

      // Sync meeting booking settings so AI agent can offer & auto-book immediately
      await api
        .patch('/meetings/settings', {
          enabled: true,
          offerInReplies: suggestTimeSlots,
          agentBooking:
            !approveEverything && categoryModes.MEETING_REQUEST === 'auto_send' ? 'AUTO' : 'APPROVE',
          sendDetails: emailBookedCalendar,
        })
        .catch(() => {});

      // Activate agent on launch
      await api.post(`/ai/agents/${saved.id}/activate`, {}).catch(() => {});
      return saved;
    },
    onSuccess: (saved) => {
      pushToast({
        title: editingAgent?.id ? 'Inbox Agent updated & live' : 'Inbox Agent launched!',
        description: 'Your 6-step configuration, calendar booking, and approval rules are now active.',
        variant: 'success',
      });
      void qc.invalidateQueries({ queryKey: ['agents'] });
      void qc.invalidateQueries({ queryKey: ['ai-agents'] });
      onCompleted?.(saved.id);
      onClose();
    },
    onError: (err) =>
      pushToast({
        title: 'Could not launch agent',
        description: err instanceof ApiClientError ? err.message : 'Check required fields and try again.',
        variant: 'error',
      }),
  });

  if (!open) return null;

  const currentStepMeta = STEPS[step - 1] ?? STEPS[0];
  const connectedIntegrations = (integrationsQuery.data ?? []).filter((i) => i.status === 'CONNECTED');
  const connectedMailboxes = connectedIntegrations.filter((i) =>
    ['GMAIL', 'OUTLOOK', 'IMAP_SMTP'].includes(i.provider)
  );
  const connectedCalendars = connectedIntegrations.filter((i) =>
    ['GOOGLE_CALENDAR', 'OUTLOOK_CALENDAR', 'CALENDLY', 'CALCOM'].includes(i.provider)
  );
  const workflows = workflowsQuery.data ?? [];

  const shareConnectUrl = `${window.location.origin}/app/integrations?connect=calendar`;

  const canContinue =
    step !== 1 || (name.trim().length >= 2 && companyName.trim().length >= 1);

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0f172a]/40 backdrop-blur-sm flex items-center justify-center p-2 sm:p-5"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={currentStepMeta.title}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl max-h-[92vh] flex flex-col rounded-[24px] bg-[#f7f9fb] border border-white/60 shadow-[0_32px_80px_-20px_rgba(15,35,50,0.45)] overflow-hidden"
      >
        {/* Pinned Top Header */}
        <div className="shrink-0 bg-white/95 backdrop-blur-md border-b border-[var(--cb-line,rgba(20,32,42,0.09))] px-5 sm:px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close setup wizard"
              className="h-8 w-8 rounded-full border border-[var(--cb-line,rgba(20,32,42,0.1))] bg-white hover:bg-zinc-100 flex items-center justify-center text-zinc-600 transition-colors shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <h1 className="text-base font-display font-bold text-[var(--cb-text,#14202a)] truncate tracking-[-0.015em]">
                {currentStepMeta.title}
              </h1>
              <p className="text-xs text-[var(--cb-muted,#4c5a65)] truncate">{currentStepMeta.subtitle}</p>
            </div>
          </div>
          <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-3 py-1 rounded-full shrink-0">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            Auto-saved {secondsAgo < 60 ? `${secondsAgo}s ago` : `${Math.floor(secondsAgo / 60)}m ago`}
          </span>
        </div>

        {/* Pinned 6-Step Progress Bar */}
        <div className="shrink-0 bg-white border-b border-[var(--cb-line,rgba(20,32,42,0.08))] px-3 sm:px-6">
          <div className="grid grid-cols-3 sm:grid-cols-6">
            {STEPS.map((s) => {
              const active = step === s.id;
              const completed = step > s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setStep(s.id)}
                  className={`relative px-2 py-3 text-center transition-colors border-b-2 ${
                    active
                      ? 'border-[var(--cb-pill,#14202a)] text-[var(--cb-text,#14202a)]'
                      : 'border-transparent text-zinc-400 hover:text-zinc-700'
                  }`}
                >
                  <div className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold">
                    {completed ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                    ) : (
                      <span
                        className={`h-4 w-4 rounded-full text-[10px] font-bold inline-flex items-center justify-center shrink-0 ${
                          active
                            ? 'bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)]'
                            : 'bg-zinc-100 text-zinc-500'
                        }`}
                      >
                        {s.id}
                      </span>
                    )}
                    <span className={active ? 'text-[var(--cb-text,#14202a)]' : completed ? 'text-zinc-700' : 'text-zinc-400'}>
                      {s.label}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Step Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="rounded-2xl border border-[var(--cb-line,rgba(20,32,42,0.09))] bg-white p-5 sm:p-7 shadow-[0_1px_2px_rgba(20,32,42,0.03)] space-y-6">
            {/* ── STEP 1: BASICS ── */}
            {step === 1 && (
              <>
                <div className="space-y-4">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-900">Agent</h2>
                    <p className="text-xs text-zinc-500">How this agent shows up in Neqtra AI and the voice it replies in.</p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-zinc-800 mb-1.5">
                        Name your Inbox Agent <span className="text-rose-500">*</span>
                      </label>
                      <input
                        value={name}
                        onChange={(e) => { setName(e.target.value); touchSaved(); }}
                        placeholder="E.g. Neqtra Sales Manager"
                        className="w-full h-10 rounded-xl border border-zinc-200 px-3 text-sm focus:outline-none focus:border-zinc-900"
                      />
                      <p className="text-[11px] text-zinc-400 mt-1">This name is for your internal reference and won't be shown to leads.</p>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-zinc-800 mb-1.5">
                        Reply Language <span className="text-rose-500">*</span>
                      </label>
                      <select
                        value={replyLanguage}
                        onChange={(e) => { setReplyLanguage(e.target.value); touchSaved(); }}
                        className="w-full h-10 rounded-xl border border-zinc-200 px-3 text-sm bg-white focus:outline-none focus:border-zinc-900"
                      >
                        {['English', 'Spanish', 'French', 'German', 'Hindi', 'Portuguese', 'Arabic', 'Auto-detect lead language'].map((l) => (
                          <option key={l} value={l}>{l}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-zinc-800 mb-1.5">
                        Sales Style <span className="text-rose-500">*</span>
                      </label>
                      <select
                        value={salesStyle}
                        onChange={(e) => { setSalesStyle(e.target.value); touchSaved(); }}
                        className="w-full h-10 rounded-xl border border-zinc-200 px-3 text-sm bg-white focus:outline-none focus:border-zinc-900"
                      >
                        {['B2B professional', 'Friendly & consultative', 'Concise & direct', 'Persuasive', 'Formal executive'].map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-zinc-800 mb-1.5">
                        Main Objective <span className="text-rose-500">*</span>
                      </label>
                      <select
                        value={mainObjective}
                        onChange={(e) => { setMainObjective(e.target.value); touchSaved(); }}
                        className="w-full h-10 rounded-xl border border-zinc-200 px-3 text-sm bg-white focus:outline-none focus:border-zinc-900"
                      >
                        {['Schedule meetings', 'Qualify leads', 'Answer product questions', 'Re-engage stalled deals'].map((o) => (
                          <option key={o} value={o}>{o}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                <hr className="border-zinc-200" />

                <div className="space-y-4">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-900">Company</h2>
                    <p className="text-xs text-zinc-500">Paste the website and we fill the rest from it. Everything stays editable.</p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-zinc-800 mb-1.5">
                        Company website <span className="text-rose-500">*</span>
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          value={companyWebsite}
                          onChange={(e) => { setCompanyWebsite(e.target.value); touchSaved(); }}
                          placeholder="https://neqtra.com"
                          className="flex-1 h-10 rounded-xl border border-zinc-200 px-3 text-sm focus:outline-none focus:border-zinc-900"
                        />
                        <Button
                          size="sm"
                          type="button"
                          loading={fillWebsiteMut.isPending}
                          disabled={!companyWebsite.trim().startsWith('http')}
                          onClick={() => fillWebsiteMut.mutate()}
                          className="h-10 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white border-0 px-3.5 shrink-0"
                        >
                          <Sparkles className="h-3.5 w-3.5" /> Fill from website
                        </Button>
                      </div>
                      <p className="text-[11px] text-zinc-400 mt-1">Full https:// address. Usually 5 to 10 seconds.</p>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-zinc-800 mb-1.5">
                        Company name <span className="text-rose-500">*</span>
                      </label>
                      <input
                        value={companyName}
                        onChange={(e) => { setCompanyName(e.target.value); touchSaved(); }}
                        placeholder="Neqtra AI"
                        className="w-full h-10 rounded-xl border border-zinc-200 px-3 text-sm focus:outline-none focus:border-zinc-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-zinc-800 mb-1.5">
                        What the company does <span className="text-rose-500">*</span>
                      </label>
                      <textarea
                        rows={3}
                        value={companyDoes}
                        onChange={(e) => { setCompanyDoes(e.target.value); touchSaved(); }}
                        placeholder="Who you are and who you help, in a sentence or two."
                        className="w-full rounded-xl border border-zinc-200 p-3 text-sm focus:outline-none focus:border-zinc-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-zinc-800 mb-1.5">
                        What you sell <span className="text-zinc-400">(optional)</span>
                      </label>
                      <textarea
                        rows={3}
                        value={companySells}
                        onChange={(e) => { setCompanySells(e.target.value); touchSaved(); }}
                        placeholder="The product or service, and the outcome it gives customers."
                        className="w-full rounded-xl border border-zinc-200 p-3 text-sm focus:outline-none focus:border-zinc-900"
                      />
                    </div>
                  </div>
                </div>

                <hr className="border-zinc-200" />

                <div className="space-y-4">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-zinc-900">Knowledge</h2>
                    <span className="text-[10px] font-bold tracking-wider uppercase bg-zinc-900 text-white px-2 py-0.5 rounded-full">
                      RECOMMENDED
                    </span>
                  </div>
                  <p className="text-xs text-zinc-500">
                    Links and answers the agent can use in replies: case studies, videos, PDFs, and your FAQ. Agents with a FAQ answer objections far better.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                    <div className="sm:col-span-3">
                      <label className="block text-xs font-medium text-zinc-700 mb-1">Resource type</label>
                      <select
                        value={resourceType}
                        onChange={(e) => setResourceType(e.target.value)}
                        className="w-full h-10 rounded-xl border border-zinc-200 px-3 text-sm bg-white"
                      >
                        {['Case study', 'Video demo', 'PDF / Deck', 'Pricing page', 'Documentation'].map((t) => (
                          <option key={t} value={t}>{t}</option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-xs font-medium text-zinc-700 mb-1">Resource title</label>
                      <input
                        value={resourceTitle}
                        onChange={(e) => setResourceTitle(e.target.value)}
                        placeholder="E.g. '2026 Customer Success Story'"
                        className="w-full h-10 rounded-xl border border-zinc-200 px-3 text-sm"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-xs font-medium text-zinc-700 mb-1">Resource URL</label>
                      <input
                        value={resourceUrl}
                        onChange={(e) => setResourceUrl(e.target.value)}
                        placeholder="https://..."
                        className="w-full h-10 rounded-xl border border-zinc-200 px-3 text-sm"
                      />
                    </div>
                    <div className="sm:col-span-1">
                      <button
                        type="button"
                        onClick={() => {
                          if (!resourceTitle.trim() || !resourceUrl.trim()) return;
                          setResources((prev) => [
                            ...prev,
                            { type: resourceType, title: resourceTitle.trim(), url: resourceUrl.trim() },
                          ]);
                          setResourceTitle('');
                          setResourceUrl('');
                          touchSaved();
                        }}
                        className="h-10 w-10 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white flex items-center justify-center"
                        title="Add resource"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  {resources.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {resources.map((r, i) => (
                        <span
                          key={`${r.url}-${i}`}
                          className="inline-flex items-center gap-1.5 text-xs bg-zinc-100 text-zinc-800 px-3 py-1 rounded-full border border-zinc-200"
                        >
                          <span className="font-semibold">{r.type}:</span> {r.title}
                          <button
                            type="button"
                            onClick={() => setResources((prev) => prev.filter((_, idx) => idx !== i))}
                            className="text-zinc-400 hover:text-zinc-900"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                      FAQ <span className="text-zinc-400">(optional)</span>
                    </label>
                    <textarea
                      rows={5}
                      value={faqText}
                      onChange={(e) => { setFaqText(e.target.value); touchSaved(); }}
                      placeholder={`Q: Do you integrate with Gmail and Outlook?\nA: Yes, plus Smartlead, Instantly, and HubSpot.\n\nQ: Is there a free trial?\nA: 14 days, no card needed.`}
                      className="w-full rounded-xl border border-zinc-200 p-3 text-sm focus:outline-none focus:border-zinc-900"
                    />
                    <p className="text-[11px] text-zinc-400 mt-1">One Q: and A: per pair; markdown is fine. Anything else you paste is kept whole.</p>
                  </div>
                </div>
              </>
            )}

            {/* ── STEP 2: INBOUND ── */}
            {step === 2 && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-sm font-semibold text-zinc-900">How should this agent receive replies?</h2>
                  <p className="text-xs text-zinc-500 mt-0.5">Choose one path for this agent. You can change this later in agent settings.</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {[
                    {
                      id: 'cold_email' as const,
                      title: 'Cold email tools',
                      desc: 'EmailBison, PlusVibe, SendKit, and more. Replies arrive via webhook from your outbound platform.',
                      icon: <Link2 className="h-4 w-4 text-zinc-900" />,
                    },
                    {
                      id: 'linkedin' as const,
                      title: 'LinkedIn tools',
                      desc: 'HeyReach, AimFox, and GetSales. LinkedIn DMs and replies via webhooks.',
                      icon: <ProviderBrandIcon id="linkedin_badge" className="h-4 w-4 rounded" />,
                    },
                    {
                      id: 'direct_mailbox' as const,
                      title: 'Direct mailbox',
                      desc: 'Gmail or Outlook in your workspace. Link mailboxes from Senders; configure filters here.',
                      icon: <Mail className="h-4 w-4 text-zinc-900" />,
                    },
                  ].map((card) => {
                    const active = inboundPath === card.id;
                    return (
                      <button
                        key={card.id}
                        type="button"
                        onClick={() => { setInboundPath(card.id); setSelectedTool(''); touchSaved(); }}
                        className={`text-left p-5 rounded-2xl border-2 transition-all ${
                          active
                            ? 'border-zinc-900 bg-zinc-50/70 shadow-sm'
                            : 'border-zinc-200 hover:border-zinc-300 bg-white'
                        }`}
                      >
                        <div className="flex items-center gap-2 font-semibold text-sm text-zinc-900 mb-2">
                          {card.icon}
                          {card.title}
                        </div>
                        <p className="text-xs text-zinc-500 leading-relaxed">{card.desc}</p>
                      </button>
                    );
                  })}
                </div>

                {/* Multi-Agent Scope & Routing */}
                <div className="p-5 rounded-2xl border border-zinc-200 bg-white space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-zinc-900">Agent routing scope</h3>
                      <p className="text-xs text-zinc-500 mt-0.5">
                        Control which conversations this agent handles. Routing priority: <strong>Senders</strong> → <strong>Trigger keywords</strong> → <strong>Workspace level</strong>.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="text-[11px] font-medium text-zinc-500" htmlFor="agent-priority-input">
                        Priority
                      </label>
                      <input
                        id="agent-priority-input"
                        type="number"
                        min={1}
                        max={1000}
                        value={priority}
                        onChange={(e) => {
                          setPriority(Number(e.target.value) || 100);
                          touchSaved();
                        }}
                        title="Lower number wins ties within the same scope tier (default 100)"
                        className="w-20 h-8 rounded-lg border border-zinc-200 px-2.5 text-xs text-zinc-900 focus:outline-none focus:border-zinc-900"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {[
                      {
                        id: 'WORKSPACE' as const,
                        title: 'Workspace level',
                        badge: 'Default fallback',
                        desc: 'Handles all workspace replies not claimed by a sender or keyword agent.',
                      },
                      {
                        id: 'TRIGGER_KEYWORDS' as const,
                        title: 'Trigger keywords',
                        badge: 'Priority 2',
                        desc: 'Activates when the email subject or body matches specific keywords.',
                      },
                      {
                        id: 'SENDERS' as const,
                        title: 'Senders level',
                        badge: 'Highest priority',
                        desc: 'Dedicated to specific mailbox addresses, sender emails, or domains.',
                      },
                    ].map((opt) => {
                      const active = scopeType === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setScopeType(opt.id);
                            touchSaved();
                          }}
                          className={`text-left p-3.5 rounded-xl border-2 transition-all ${
                            active
                              ? 'border-zinc-900 bg-zinc-50/80'
                              : 'border-zinc-200 hover:border-zinc-300 bg-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="text-xs font-semibold text-zinc-900">{opt.title}</span>
                            <span
                              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                                active ? 'bg-zinc-900 text-white' : 'bg-zinc-100 text-zinc-600'
                              }`}
                            >
                              {opt.badge}
                            </span>
                          </div>
                          <p className="text-[11px] text-zinc-500 leading-relaxed">{opt.desc}</p>
                        </button>
                      );
                    })}
                  </div>

                  {scopeType === 'SENDERS' && (
                    <div className="space-y-2.5 pt-1 border-t border-zinc-100">
                      <label className="block text-xs font-medium text-zinc-800">
                        Sender emails or domains <span className="text-zinc-400 font-normal">(e.g. sales@acme.com or @enterprise.io)</span>
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          value={senderInput}
                          onChange={(e) => setSenderInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              const v = senderInput.trim().toLowerCase();
                              if (v && !senderEmails.includes(v)) {
                                setSenderEmails((prev) => [...prev, v]);
                                touchSaved();
                              }
                              setSenderInput('');
                            }
                          }}
                          placeholder="sales@neqtra.com or @acme.com"
                          className="flex-1 h-9 rounded-xl border border-zinc-200 px-3 text-xs focus:outline-none focus:border-zinc-900"
                        />
                        <Button
                          size="sm"
                          type="button"
                          variant="secondary"
                          onClick={() => {
                            const v = senderInput.trim().toLowerCase();
                            if (v && !senderEmails.includes(v)) {
                              setSenderEmails((prev) => [...prev, v]);
                              touchSaved();
                            }
                            setSenderInput('');
                          }}
                          className="h-9 rounded-xl text-xs"
                        >
                          <Plus className="h-3.5 w-3.5" /> Add
                        </Button>
                      </div>
                      {senderEmails.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {senderEmails.map((addr) => (
                            <span
                              key={addr}
                              className="inline-flex items-center gap-1.5 text-xs bg-sky-50 text-sky-800 border border-sky-200 px-2.5 py-1 rounded-full"
                            >
                              {addr}
                              <button
                                type="button"
                                onClick={() => {
                                  setSenderEmails((prev) => prev.filter((x) => x !== addr));
                                  touchSaved();
                                }}
                                className="text-sky-500 hover:text-sky-900"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {scopeType === 'TRIGGER_KEYWORDS' && (
                    <div className="space-y-2.5 pt-1 border-t border-zinc-100">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="block text-xs font-medium text-zinc-800">
                          Trigger keywords <span className="text-zinc-400 font-normal">(matched against email subject &amp; body)</span>
                        </label>
                        <div className="inline-flex rounded-lg border border-zinc-200 p-0.5 bg-zinc-50 text-[11px]">
                          {(['any', 'all'] as const).map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => {
                                setKeywordMatch(m);
                                touchSaved();
                              }}
                              className={`px-2.5 py-0.5 rounded-md font-medium transition-colors ${
                                keywordMatch === m ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:text-zinc-900'
                              }`}
                            >
                              Match {m}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          value={keywordInput}
                          onChange={(e) => setKeywordInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              const v = keywordInput.trim();
                              if (v && !keywords.includes(v)) {
                                setKeywords((prev) => [...prev, v]);
                                touchSaved();
                              }
                              setKeywordInput('');
                            }
                          }}
                          placeholder="e.g. enterprise, pricing, partnership"
                          className="flex-1 h-9 rounded-xl border border-zinc-200 px-3 text-xs focus:outline-none focus:border-zinc-900"
                        />
                        <Button
                          size="sm"
                          type="button"
                          variant="secondary"
                          onClick={() => {
                            const v = keywordInput.trim();
                            if (v && !keywords.includes(v)) {
                              setKeywords((prev) => [...prev, v]);
                              touchSaved();
                            }
                            setKeywordInput('');
                          }}
                          className="h-9 rounded-xl text-xs"
                        >
                          <Plus className="h-3.5 w-3.5" /> Add
                        </Button>
                      </div>
                      {keywords.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {keywords.map((kw) => (
                            <span
                              key={kw}
                              className="inline-flex items-center gap-1.5 text-xs bg-violet-50 text-violet-800 border border-violet-200 px-2.5 py-1 rounded-full"
                            >
                              {kw}
                              <button
                                type="button"
                                onClick={() => {
                                  setKeywords((prev) => prev.filter((x) => x !== kw));
                                  touchSaved();
                                }}
                                className="text-violet-500 hover:text-violet-900"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {inboundPath === 'direct_mailbox' && (
                  <div className="space-y-4">
                    {/* Help banner */}
                    <div className="px-4 py-3 rounded-xl border border-zinc-200 bg-white flex flex-wrap items-center justify-between gap-3">
                      <span className="inline-flex items-center gap-2 text-xs text-zinc-600">
                        <CircleHelp className="h-4 w-4 text-zinc-400 shrink-0" />
                        Need help linking Gmail or Outlook mailboxes to this agent?
                      </span>
                      <Button
                        size="sm"
                        variant="secondary"
                        type="button"
                        onClick={() => navigate('/app/mailboxes')}
                        className="rounded-xl text-xs h-8"
                      >
                        Get help setting up mailboxes
                      </Button>
                    </div>

                    {/* Link an existing mailbox */}
                    <div className="p-5 rounded-2xl border border-zinc-200 bg-white space-y-3">
                      <h3 className="text-sm font-semibold text-zinc-900">Link an existing mailbox</h3>
                      <p className="text-xs text-zinc-500">
                        Mailboxes that are connected in your workspace but not yet assigned to any inbox agent. To move a mailbox from another agent, unlink it under{' '}
                        <button type="button" onClick={() => navigate('/app/mailboxes')} className="font-semibold text-zinc-900 underline underline-offset-2">
                          Mailboxes
                        </button>{' '}
                        first, then link it here.
                      </p>
                      {connectedMailboxes.filter((m) => !linkedMailboxIds.includes(m.id)).length === 0 ? (
                        <p className="text-xs text-zinc-500 pt-1">
                          No unassigned mailboxes in this scope. Add one under{' '}
                          <button type="button" onClick={() => navigate('/app/mailboxes')} className="font-semibold text-zinc-900 underline underline-offset-2">
                            Mailboxes
                          </button>
                          , or unlink a mailbox from an agent there first.
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {connectedMailboxes
                            .filter((m) => !linkedMailboxIds.includes(m.id))
                            .map((m) => (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => {
                                  setLinkedMailboxIds((prev) => [...prev, m.id]);
                                  touchSaved();
                                }}
                                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-zinc-200 hover:border-zinc-900 bg-zinc-50 text-xs font-medium text-zinc-800 transition-colors"
                              >
                                <Mail className="h-3.5 w-3.5 text-zinc-600" />
                                {m.displayName} ({m.provider})
                                <span className="text-[11px] font-semibold text-emerald-700">+ Link</span>
                              </button>
                            ))}
                        </div>
                      )}
                    </div>

                    {/* Direct Email Accounts */}
                    <div className="p-5 rounded-2xl border border-zinc-200 bg-white space-y-3">
                      <h3 className="text-sm font-semibold text-zinc-900 flex items-center gap-2">
                        <Mail className="h-4 w-4 text-zinc-800" />
                        Direct Email Accounts
                      </h3>
                      <p className="text-xs text-zinc-500">
                        Mailboxes linked to this agent appear here. Add or connect them from Mailboxes; warmup and ignore phrases are edited per mailbox. Workspace-wide marketing/block filters are under Mailboxes → Settings.
                      </p>
                      {linkedMailboxIds.length === 0 ? (
                        <p className="text-xs text-zinc-500 pt-1">
                          No mailboxes linked to this agent yet. Use Mailboxes to add one.
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {connectedMailboxes
                            .filter((m) => linkedMailboxIds.includes(m.id))
                            .map((m) => (
                              <span
                                key={m.id}
                                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-800"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                {m.displayName} ({m.provider})
                                <button
                                  type="button"
                                  onClick={() => setLinkedMailboxIds((prev) => prev.filter((id) => id !== m.id))}
                                  className="text-emerald-700 hover:text-zinc-900"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </span>
                            ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {inboundPath !== 'direct_mailbox' && (
                  <div className="p-5 rounded-2xl border border-zinc-200 space-y-4">
                    <div className="flex items-start gap-3">
                      <div className="h-8 w-8 rounded-full bg-zinc-50 border border-zinc-200 flex items-center justify-center shrink-0 mt-0.5">
                        {inboundPath === 'linkedin' ? (
                          <ProviderBrandIcon id="linkedin_badge" className="h-4 w-4 rounded" />
                        ) : (
                          <Mail className="h-4 w-4 text-zinc-700" />
                        )}
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-zinc-900">
                          {inboundPath === 'cold_email' ? 'Connect new outbound tool' : 'Connect LinkedIn tool'}
                        </p>
                        <p className="text-xs text-zinc-500">
                          {inboundPath === 'cold_email'
                            ? 'Select your cold email tool and enter connection details.'
                            : 'HeyReach, AimFox, or GetSales, connect via API and webhook replies.'}
                        </p>
                      </div>
                    </div>
                    <p className="text-xs font-medium text-zinc-700">
                      {inboundPath === 'cold_email' ? 'Tool provider' : 'LinkedIn tool'}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      {(inboundPath === 'cold_email' ? COLD_EMAIL_PROVIDERS : LINKEDIN_PROVIDERS).map((p) => {
                        const chosen = selectedTool === p.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => { setSelectedTool(p.id); touchSaved(); }}
                            className={`flex items-center justify-between gap-3 p-3.5 rounded-xl border text-left transition-all ${
                              chosen ? 'border-zinc-900 bg-zinc-50 shadow-sm' : 'border-zinc-200 hover:border-zinc-300 bg-white'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <ProviderBrandIcon id={p.id} className="h-8 w-8 shrink-0" />
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-zinc-900 truncate">{p.name}</p>
                                <p className="text-[10.5px] text-zinc-500 leading-snug">{p.sub}</p>
                              </div>
                            </div>
                            <span className={`h-4 w-4 rounded-full border shrink-0 flex items-center justify-center ${chosen ? 'border-zinc-900 bg-zinc-900' : 'border-zinc-300'}`}>
                              {chosen && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    <div className="space-y-2 pt-1">
                      {selectedTool && (
                        <input
                          type="password"
                          value={toolApiKey}
                          onChange={(e) => setToolApiKey(e.target.value)}
                          placeholder={`Paste ${selectedTool} API key (optional — configure webhook later)`}
                          className="w-full h-10 rounded-xl border border-zinc-200 px-3 text-sm"
                        />
                      )}
                      <div>
                        <Button
                          size="sm"
                          type="button"
                          disabled={!selectedTool}
                          loading={provisionOutreachWebhookMut.isPending}
                          onClick={() => provisionOutreachWebhookMut.mutate()}
                          className="h-10 rounded-full bg-zinc-800 hover:bg-zinc-900 disabled:bg-zinc-400 text-white border-0 px-5"
                        >
                          <Check className="h-3.5 w-3.5" /> Connect &amp; generate webhook URL
                        </Button>
                        {!selectedTool && (
                          <p className="text-[11px] text-zinc-500 mt-1.5">Select a provider to continue</p>
                        )}
                      </div>

                      {outreachWebhook && outreachWebhook.provider === selectedTool && (
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-2 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-emerald-900 inline-flex items-center gap-1.5">
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                              Live Inbound Webhook URL ({outreachWebhook.provider})
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard.writeText(outreachWebhook.webhookUrlWithSecret);
                                pushToast({ title: 'Webhook URL copied to clipboard', variant: 'success' });
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold"
                            >
                              <Copy className="h-3 w-3" /> Copy URL
                            </button>
                          </div>
                          <code className="block w-full break-all rounded-lg bg-white/90 border border-emerald-200 px-2.5 py-2 text-[11px] text-zinc-800">
                            {outreachWebhook.webhookUrlWithSecret}
                          </code>
                          <p className="text-[11px] text-emerald-800">
                            Paste this URL into <strong>{outreachWebhook.provider}</strong> → Webhooks (Event: <strong>Reply Received</strong>). Alternatively, send the base URL with header <code>X-Webhook-Secret</code>.
                          </p>
                        </div>
                      )}
                    </div>
                    <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200/80 text-[11px] text-amber-900">
                      <strong>Setup note:</strong> Configure your tool with webhook scope set to <strong>account level</strong> and event type to <strong>"Reply"</strong>. (Limit: one webhook per account level).
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ── STEP 3: RESPONSE ── */}
            {step === 3 && (
              <div className="space-y-6">
                <div className="p-5 rounded-2xl border border-zinc-200 space-y-4">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-900">Trigger keywords</h2>
                    <p className="text-xs text-zinc-500">Email keywords match subject/body; leave empty on Direct mailbox to handle all inbound leads.</p>
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={keywordInput}
                      onChange={(e) => setKeywordInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && keywordInput.trim()) {
                          e.preventDefault();
                          setKeywords((prev) => [...new Set([...prev, keywordInput.trim()])]);
                          setKeywordInput('');
                          touchSaved();
                        }
                      }}
                      placeholder="Enter a keyword (e.g., pricing, demo, @YourCompany)"
                      className="flex-1 h-10 rounded-xl border border-zinc-200 px-3 text-sm"
                    />
                    <Button
                      size="sm"
                      type="button"
                      onClick={() => {
                        if (!keywordInput.trim()) return;
                        setKeywords((prev) => [...new Set([...prev, keywordInput.trim()])]);
                        setKeywordInput('');
                        touchSaved();
                      }}
                      className="h-10 rounded-full bg-zinc-900 text-white border-0 px-4"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add
                    </Button>
                  </div>
                  <div className="flex items-center gap-3 text-xs">
                    <span className="font-medium text-zinc-700">Keyword matching</span>
                    <div className="inline-flex rounded-lg border border-zinc-200 overflow-hidden">
                      {(['any', 'all'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => { setKeywordMatch(m); touchSaved(); }}
                          className={`px-3 py-1 text-xs font-medium ${keywordMatch === m ? 'bg-zinc-900 text-white' : 'bg-white text-zinc-600'}`}
                        >
                          Match {m}
                        </button>
                      ))}
                    </div>
                  </div>
                  {keywords.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {keywords.map((k) => (
                        <span key={k} className="inline-flex items-center gap-1.5 text-xs bg-zinc-100 text-zinc-800 px-3 py-1 rounded-full">
                          {k}
                          <button type="button" onClick={() => setKeywords((p) => p.filter((x) => x !== k))}>
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200/80 text-xs text-amber-900 flex items-center gap-2">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      No keywords set — the agent will evaluate all incoming lead replies on connected channels.
                    </div>
                  )}
                </div>

                {/* 3-Column Response Rules */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  <div className="p-5 rounded-2xl border border-zinc-200 space-y-3">
                    <div>
                      <h3 className="text-sm font-semibold text-zinc-900">Stop the agent when</h3>
                      <p className="text-xs text-zinc-500">Someone from these addresses or domains replies in the thread</p>
                    </div>
                    <div className="flex gap-2">
                      <input
                        value={stopInput}
                        onChange={(e) => setStopInput(e.target.value)}
                        placeholder="email or domain (e.g. acme.com)"
                        className="flex-1 h-9 rounded-xl border border-zinc-200 px-3 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!stopInput.trim()) return;
                          setStopAddresses((p) => [...new Set([...p, stopInput.trim()])]);
                          setStopInput('');
                          touchSaved();
                        }}
                        className="h-9 w-9 rounded-full bg-zinc-900 text-white flex items-center justify-center shrink-0"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {stopAddresses.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {stopAddresses.map((addr) => (
                          <span key={addr} className="inline-flex items-center gap-1 text-[11px] bg-zinc-100 px-2.5 py-1 rounded-full">
                            {addr}
                            <button type="button" onClick={() => setStopAddresses((p) => p.filter((x) => x !== addr))}>
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[11px] text-zinc-400 border border-dashed border-zinc-200 rounded-xl p-3">
                        Add an address or whole domain (e.g. neqtra.com). When one of them replies in a thread, the agent stops and the person takes over.
                      </p>
                    )}
                  </div>

                  <div className="p-5 rounded-2xl border border-zinc-200 space-y-3">
                    <div>
                      <h3 className="text-sm font-semibold text-zinc-900">Reply logic <span className="text-rose-500">*</span></h3>
                      <p className="text-xs text-zinc-500">Which emails get a response</p>
                    </div>
                    <div className="space-y-2.5 text-xs">
                      {[
                        { id: 'only_positive' as const, label: 'Only positive' },
                        { id: 'all' as const, label: 'All replies' },
                        { id: 'first_positive' as const, label: 'Only first positive reply', sub: 'Replies to the first positive reply, then stops.' },
                      ].map((opt) => (
                        <label key={opt.id} className="flex items-start gap-2.5 cursor-pointer">
                          <input
                            type="radio"
                            name="replyLogic"
                            checked={replyLogic === opt.id}
                            onChange={() => { setReplyLogic(opt.id); touchSaved(); }}
                            className="mt-0.5 accent-zinc-900"
                          />
                          <div>
                            <span className="font-medium text-zinc-900">{opt.label}</span>
                            {opt.sub && <p className="text-[11px] text-zinc-400">{opt.sub}</p>}
                          </div>
                        </label>
                      ))}
                    </div>
                    <p className="text-[11px] text-zinc-400 pt-1">Out-of-office, automated and unsubscribe replies are never answered in any mode.</p>
                  </div>

                  <div className="p-5 rounded-2xl border border-zinc-200 space-y-3">
                    <div>
                      <h3 className="text-sm font-semibold text-zinc-900">Categorization <span className="text-rose-500">*</span></h3>
                      <p className="text-xs text-zinc-500">Tag processed emails</p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {DEFAULT_TAGS.map((tag) => {
                        const active = selectedTags.includes(tag.id);
                        return (
                          <button
                            key={tag.id}
                            type="button"
                            onClick={() => {
                              setSelectedTags((prev) =>
                                prev.includes(tag.id) ? prev.filter((x) => x !== tag.id) : [...prev, tag.id]
                              );
                              touchSaved();
                            }}
                            className={`inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1 rounded-full border transition-opacity ${
                              active ? tag.tone : 'bg-zinc-50 text-zinc-400 border-zinc-200 opacity-60'
                            }`}
                          >
                            {tag.id}
                            {active && <X className="h-2.5 w-2.5" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Behaviour Accordion */}
                <div className="rounded-2xl border border-zinc-200 divide-y divide-zinc-200">
                  <div className="p-5">
                    <h3 className="text-sm font-semibold text-zinc-900">Behaviour</h3>
                    <p className="text-xs text-zinc-500">Optional. Each row shows what is set; open one to change it.</p>
                  </div>

                  {[
                    {
                      id: 'followup',
                      title: 'Smart follow-up',
                      desc: 'Nudge leads who go quiet after a reply. Set how many follow-ups and how long to wait between them.',
                      pill: smartFollowUp ? `${followUpCount}x · every ${followUpDays}d` : 'Off',
                      checked: smartFollowUp,
                      onToggle: setSmartFollowUp,
                      body: (
                        <div className="grid grid-cols-2 gap-3 pt-3">
                          <label className="text-xs text-zinc-600">
                            Max follow-ups
                            <input type="number" min={1} max={5} value={followUpCount} onChange={(e) => setFollowUpCount(Number(e.target.value))} className="mt-1 w-full h-9 rounded-lg border border-zinc-200 px-2.5" />
                          </label>
                          <label className="text-xs text-zinc-600">
                            Wait days between nudges
                            <input type="number" min={1} max={14} value={followUpDays} onChange={(e) => setFollowUpDays(Number(e.target.value))} className="mt-1 w-full h-9 rounded-lg border border-zinc-200 px-2.5" />
                          </label>
                        </div>
                      ),
                    },
                    {
                      id: 'instructions',
                      title: 'Custom instructions',
                      desc: 'What the agent should say and do in plain language (e.g. "Never mention pricing", "Always offer a demo").',
                      pill: customInstructionsEnabled ? 'Custom' : 'Off',
                      checked: customInstructionsEnabled,
                      onToggle: setCustomInstructionsEnabled,
                      body: (
                        <textarea
                          rows={3}
                          value={customInstructions}
                          onChange={(e) => setCustomInstructions(e.target.value)}
                          placeholder="E.g. Always keep replies under 4 sentences and suggest a 15-minute intro call."
                          className="mt-3 w-full rounded-xl border border-zinc-200 p-3 text-xs"
                        />
                      ),
                    },
                    {
                      id: 'delay',
                      title: 'Reply delay',
                      desc: 'Wait a random amount of time within a range before drafting, so replies feel human.',
                      pill: replyDelayEnabled ? `${replyDelayMin}–${replyDelayMax} min` : 'Instant',
                      checked: replyDelayEnabled,
                      onToggle: setReplyDelayEnabled,
                      body: (
                        <div className="grid grid-cols-2 gap-3 pt-3">
                          <label className="text-xs text-zinc-600">
                            Min minutes
                            <input type="number" min={1} max={60} value={replyDelayMin} onChange={(e) => setReplyDelayMin(Number(e.target.value))} className="mt-1 w-full h-9 rounded-lg border border-zinc-200 px-2.5" />
                          </label>
                          <label className="text-xs text-zinc-600">
                            Max minutes
                            <input type="number" min={1} max={120} value={replyDelayMax} onChange={(e) => setReplyDelayMax(Number(e.target.value))} className="mt-1 w-full h-9 rounded-lg border border-zinc-200 px-2.5" />
                          </label>
                        </div>
                      ),
                    },
                    {
                      id: 'hours',
                      title: 'Only draft during working hours',
                      desc: 'Off by default, so the agent works around the clock.',
                      pill: workingHoursOnly ? '9 AM – 6 PM' : 'Around the clock',
                      checked: workingHoursOnly,
                      onToggle: setWorkingHoursOnly,
                      body: null,
                    },
                    {
                      id: 'qualify',
                      title: 'Qualify leads before drafting',
                      desc: 'Drafting continues only when the lead matches your ICP criteria.',
                      pill: qualifyLeads ? 'On' : 'Off',
                      checked: qualifyLeads,
                      onToggle: setQualifyLeads,
                      body: null,
                    },
                  ].map((row) => (
                    <div key={row.id} className="p-4 sm:px-5">
                      <div className="flex items-center justify-between gap-4">
                        <button
                          type="button"
                          onClick={() => setOpenBehaviour(openBehaviour === row.id ? null : row.id)}
                          className="text-left flex-1 min-w-0"
                        >
                          <p className="text-xs font-semibold text-zinc-900">{row.title}</p>
                          <p className="text-[11px] text-zinc-500 mt-0.5">{row.desc}</p>
                        </button>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="text-[11px] text-zinc-500 bg-zinc-100 px-2.5 py-0.5 rounded-full">
                            • {row.pill}
                          </span>
                          {row.body && (
                            <button
                              type="button"
                              onClick={() => setOpenBehaviour(openBehaviour === row.id ? null : row.id)}
                              className="text-zinc-400 hover:text-zinc-700"
                            >
                              <ChevronDown className={`h-4 w-4 transition-transform ${openBehaviour === row.id ? 'rotate-180' : ''}`} />
                            </button>
                          )}
                          <Switch
                            checked={row.checked}
                            onChange={(v) => {
                              row.onToggle(v);
                              if (v && row.body) setOpenBehaviour(row.id);
                              touchSaved();
                            }}
                            label={row.title}
                          />
                        </div>
                      </div>
                      {openBehaviour === row.id && row.body}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* ── STEP 4: CALENDAR ── */}
            {step === 4 && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="h-8 w-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
                      <Calendar className="h-4 w-4" />
                    </div>
                    <h2 className="text-sm font-semibold text-zinc-900">Calendar mode</h2>
                  </div>
                  <div className="inline-flex rounded-xl bg-zinc-100 p-1 text-xs font-medium">
                    <button
                      type="button"
                      onClick={() => { setCalendarMode('single'); touchSaved(); }}
                      className={`px-3 py-1.5 rounded-lg transition-colors ${calendarMode === 'single' ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500'}`}
                    >
                      Single
                    </button>
                    <button
                      type="button"
                      onClick={() => { setCalendarMode('round_robin'); touchSaved(); }}
                      className={`px-3 py-1.5 rounded-lg transition-colors ${calendarMode === 'round_robin' ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500'}`}
                    >
                      Multi (round robin)
                    </button>
                  </div>
                </div>

                <div className="p-5 rounded-2xl border border-zinc-200 space-y-5">
                  <div>
                    <h3 className="text-sm font-semibold text-zinc-900">Connect calendar</h3>
                    <p className="text-xs text-zinc-500">
                      Link an existing calendar or connect a new one. In Multi (round robin) mode, Neqtra automatically assigns an available teammate and includes their contact details in the confirmation reply.
                    </p>
                  </div>

                  <div className="p-4 rounded-xl bg-zinc-50 border border-zinc-200/80 space-y-2">
                    <p className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                      <Link2 className="h-3 w-3" /> Share link with teammate / client
                    </p>
                    <div className="flex items-center gap-2">
                      <input
                        readOnly
                        value={shareConnectUrl}
                        className="flex-1 h-9 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-mono text-zinc-700"
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(shareConnectUrl);
                          pushToast({ title: 'Calendar connect link copied', variant: 'success' });
                        }}
                      >
                        <Copy className="h-3.5 w-3.5" /> Copy
                      </Button>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="h-px flex-1 bg-zinc-200" />
                    <span className="text-[10.5px] font-semibold tracking-wider uppercase text-zinc-400">
                      OR CONNECT DIRECTLY
                    </span>
                    <div className="h-px flex-1 bg-zinc-200" />
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
                    {CALENDAR_PROVIDERS.map((p) => {
                      const isConnected = connectedCalendars.some((c) => c.provider === p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => navigate('/app/integrations')}
                          className={`p-3.5 rounded-xl border text-center transition-all hover:border-zinc-400 hover:shadow-sm ${
                            isConnected ? 'border-emerald-300 bg-emerald-50/40' : 'border-zinc-200 bg-white'
                          }`}
                        >
                          <div className="mx-auto mb-2 flex items-center justify-center">
                            <ProviderBrandIcon id={p.id} className="h-10 w-10" />
                          </div>
                          <p className="text-xs font-semibold text-zinc-900 leading-tight">{p.name}</p>
                          <p className="text-[10px] text-zinc-500 mt-0.5">
                            {isConnected ? 'Connected' : p.sub}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Meeting settings */}
                <div className="rounded-2xl border border-zinc-200 divide-y divide-zinc-200">
                  <div className="p-5">
                    <h3 className="text-sm font-semibold text-zinc-900">Meeting settings</h3>
                    <p className="text-xs text-zinc-500">Optional. Each row shows what is configured; open one to change it.</p>
                  </div>

                  <div className="p-4 sm:px-5 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-xs font-semibold text-zinc-900">Suggest time slots</p>
                      <p className="text-[11px] text-zinc-500">When on, the agent checks availability and proposes specific times in its replies.</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-[11px] bg-zinc-100 text-zinc-600 px-2.5 py-0.5 rounded-full">
                        • {suggestTimeSlots ? 'On' : 'Off'}
                      </span>
                      <Switch checked={suggestTimeSlots} onChange={(v) => { setSuggestTimeSlots(v); touchSaved(); }} label="Suggest time slots" />
                    </div>
                  </div>

                  <div className="p-4 sm:px-5 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-xs font-semibold text-zinc-900">Number of time slots to offer</p>
                      <p className="text-[11px] text-zinc-500">How many specific meeting times the agent proposes in a single reply.</p>
                    </div>
                    <select
                      value={slotsToOffer}
                      onChange={(e) => { setSlotsToOffer(Number(e.target.value)); touchSaved(); }}
                      className="h-9 rounded-xl border border-zinc-200 px-3 text-xs bg-white"
                    >
                      {[2, 3, 4, 5].map((n) => (
                        <option key={n} value={n}>{n}</option>
                      ))}
                    </select>
                  </div>

                  <div className="p-4 sm:px-5 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-xs font-semibold text-zinc-900">Leads' usual timezone <span className="text-zinc-400">(optional)</span></p>
                      <p className="text-[11px] text-zinc-500">Used only when the agent cannot tell a lead's timezone from their details.</p>
                    </div>
                    <select
                      value={leadTimezone}
                      onChange={(e) => { setLeadTimezone(e.target.value); touchSaved(); }}
                      className="h-9 rounded-xl border border-zinc-200 px-3 text-xs bg-white"
                    >
                      <option value="">Not set · calendar's timezone</option>
                      <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                      <option value="America/New_York">America/New_York (EST)</option>
                      <option value="America/Los_Angeles">America/Los_Angeles (PST)</option>
                      <option value="Europe/London">Europe/London (GMT)</option>
                      <option value="UTC">UTC</option>
                    </select>
                  </div>

                  <div className="p-4 sm:px-5 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-xs font-semibold text-zinc-900">Email the booked calendar & teammate too</p>
                      <p className="text-[11px] text-zinc-500">Meeting-booked alerts go to the assigned teammate and confirmation details go to the lead.</p>
                    </div>
                    <Switch checked={emailBookedCalendar} onChange={(v) => { setEmailBookedCalendar(v); touchSaved(); }} label="Email booked calendar" />
                  </div>

                  {[
                    { id: 'bookingLink', title: 'Booking links', desc: 'External Cal.com or Calendly link override.', value: bookingLinkOverride, set: setBookingLinkOverride, placeholder: 'https://cal.com/your-team/intro' },
                    { id: 'guests', title: 'Meeting invite guests', desc: 'People to CC on replies and meeting invites (comma-separated).', value: inviteGuests, set: setInviteGuests, placeholder: 'manager@neqtra.com' },
                    { id: 'alerts', title: 'Booking alert recipients', desc: 'Additional teammates notified when a meeting is booked.', value: bookingAlertRecipients, set: setBookingAlertRecipients, placeholder: 'sales-ops@neqtra.com' },
                    { id: 'video', title: 'Video call link', desc: 'Leave empty to use Google Meet; paste a Zoom or Teams link to override.', value: videoCallLink, set: setVideoCallLink, placeholder: 'https://zoom.us/j/...' },
                  ].map((r) => (
                    <div key={r.id} className="p-4 sm:px-5">
                      <button
                        type="button"
                        onClick={() => setOpenMeetingRow(openMeetingRow === r.id ? null : r.id)}
                        className="w-full flex items-center justify-between gap-4 text-left"
                      >
                        <div>
                          <p className="text-xs font-semibold text-zinc-900">{r.title}</p>
                          <p className="text-[11px] text-zinc-500">{r.desc}</p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] bg-zinc-100 text-zinc-600 px-2.5 py-0.5 rounded-full max-w-[180px] truncate">
                            • {r.value.trim() || (r.id === 'video' ? 'Google Meet (default)' : 'Not set')}
                          </span>
                          <ChevronDown className={`h-4 w-4 text-zinc-400 transition-transform ${openMeetingRow === r.id ? 'rotate-180' : ''}`} />
                        </div>
                      </button>
                      {openMeetingRow === r.id && (
                        <input
                          value={r.value}
                          onChange={(e) => { r.set(e.target.value); touchSaved(); }}
                          placeholder={r.placeholder}
                          className="mt-3 w-full h-9 rounded-xl border border-zinc-200 px-3 text-xs"
                        />
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* ── STEP 5: WORKFLOWS ── */}
            {step === 5 && (
              <div className="p-5 rounded-2xl border border-zinc-200 space-y-4">
                <div className="flex items-center gap-2.5">
                  <div className="h-8 w-8 rounded-lg bg-zinc-100 text-zinc-700 flex items-center justify-center">
                    <Workflow className="h-4 w-4" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-900">Workflows</h2>
                    <p className="text-xs text-zinc-500">Turn on the workflows that should run for this agent's leads. They use this agent's calendar, sending account, and CRM.</p>
                  </div>
                </div>

                {workflows.length === 0 ? (
                  <div className="border border-dashed border-zinc-200 rounded-2xl py-12 px-6 text-center space-y-3">
                    <div className="mx-auto h-10 w-10 rounded-xl bg-zinc-100 text-zinc-500 flex items-center justify-center">
                      <Workflow className="h-5 w-5" />
                    </div>
                    <p className="text-sm font-semibold text-zinc-900">No workflows yet</p>
                    <p className="text-xs text-zinc-500 max-w-md mx-auto">
                      You can skip this step. Build a workflow later in Workflows and connect this agent there.
                    </p>
                    <div className="flex items-center justify-center gap-3 pt-1">
                      <Button size="sm" variant="secondary" type="button" onClick={() => navigate('/app/automation')}>
                        <Plus className="h-3.5 w-3.5" /> Create a workflow
                      </Button>
                      <button
                        type="button"
                        onClick={() => setStep(6)}
                        className="text-xs text-zinc-500 hover:text-zinc-900"
                      >
                        or press Continue to skip →
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="divide-y divide-zinc-200 border border-zinc-200 rounded-xl">
                    {workflows.map((wf) => {
                      const on = linkedWorkflowIds.includes(wf.id);
                      return (
                        <div key={wf.id} className="p-4 flex items-center justify-between gap-4">
                          <div>
                            <p className="text-xs font-semibold text-zinc-900">{wf.name}</p>
                            <p className="text-[11px] text-zinc-500">Status: {wf.status}</p>
                          </div>
                          <Switch
                            checked={on}
                            onChange={(v) => {
                              setLinkedWorkflowIds((prev) =>
                                v ? [...new Set([...prev, wf.id])] : prev.filter((id) => id !== wf.id)
                              );
                              touchSaved();
                            }}
                            label={wf.name}
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* ── STEP 6: APPROVALS ── */}
            {step === 6 && (
              <div className="space-y-6">
                <div className="p-5 rounded-2xl border border-zinc-200 space-y-4">
                  <div className="flex items-start gap-3">
                    <div className="h-8 w-8 rounded-lg bg-zinc-100 text-zinc-700 flex items-center justify-center shrink-0">
                      <Filter className="h-4 w-4" />
                    </div>
                    <div>
                      <h2 className="text-sm font-semibold text-zinc-900">Which replies go out on their own</h2>
                      <p className="text-xs text-zinc-500">Auto-send replies leave immediately. Everything else waits in Unified Inbox for a person.</p>
                    </div>
                  </div>

                  <div className="p-4 rounded-xl border border-zinc-200 bg-zinc-50/50 flex items-center justify-between gap-4">
                    <div>
                      <span className="text-xs font-semibold text-zinc-900">Approve everything</span>{' '}
                      <span className="text-xs text-zinc-500">Nothing sends without a person, whatever is set below.</span>
                    </div>
                    <Switch checked={approveEverything} onChange={(v) => { setApproveEverything(v); touchSaved(); }} label="Approve everything" />
                  </div>

                  <div className="rounded-xl border border-zinc-200 overflow-hidden">
                    <div className="px-4 py-2.5 bg-zinc-50 border-b border-zinc-200 flex items-center justify-between text-xs text-zinc-500">
                      <span>
                        <strong className="text-zinc-900">{autoSendCount}</strong> auto-send /{' '}
                        <strong className="text-zinc-900">{APPROVAL_CATEGORIES.length - autoSendCount}</strong> need approval
                      </span>
                      <span>Pick per category</span>
                    </div>
                    <div className="divide-y divide-zinc-200">
                      {APPROVAL_CATEGORIES.map((cat) => {
                        const mode = approveEverything ? 'needs_approval' : categoryModes[cat.key] ?? 'needs_approval';
                        return (
                          <div key={cat.key} className="p-4 flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-md border shrink-0 ${cat.tone}`}>
                                {cat.label}
                              </span>
                              <span className="text-xs text-zinc-600">{cat.desc}</span>
                            </div>
                            <div className="inline-flex rounded-lg border border-zinc-200 overflow-hidden text-xs shrink-0">
                              <button
                                type="button"
                                disabled={approveEverything}
                                onClick={() => {
                                  setCategoryModes((p) => ({ ...p, [cat.key]: 'auto_send' }));
                                  touchSaved();
                                }}
                                className={`px-3 py-1.5 font-medium transition-colors ${
                                  mode === 'auto_send' ? 'bg-zinc-900 text-white' : 'bg-white text-zinc-600 hover:bg-zinc-50'
                                } disabled:opacity-40`}
                              >
                                Auto-send
                              </button>
                              <button
                                type="button"
                                disabled={approveEverything}
                                onClick={() => {
                                  setCategoryModes((p) => ({ ...p, [cat.key]: 'needs_approval' }));
                                  touchSaved();
                                }}
                                className={`px-3 py-1.5 font-medium transition-colors ${
                                  mode === 'needs_approval' ? 'bg-zinc-900 text-white' : 'bg-white text-zinc-600 hover:bg-zinc-50'
                                } disabled:opacity-40`}
                              >
                                Needs approval
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Notifications */}
                <div className="rounded-2xl border border-zinc-200 divide-y divide-zinc-200">
                  <div className="p-5">
                    <h3 className="text-sm font-semibold text-zinc-900">Notifications</h3>
                    <p className="text-xs text-zinc-500">Where new drafts, approvals and booked meetings get announced.</p>
                  </div>
                  <div className="p-4 sm:px-5">
                    <button
                      type="button"
                      onClick={() => setOpenNotifRow(openNotifRow === 'email' ? null : 'email')}
                      className="w-full flex items-center justify-between gap-4 text-left"
                    >
                      <div className="flex items-start gap-3">
                        <Mail className="h-4 w-4 text-zinc-700 mt-0.5 shrink-0" />
                        <div>
                          <p className="text-xs font-semibold text-zinc-900">Email</p>
                          <p className="text-[11px] text-zinc-500">Recipients get every new draft and booked meeting alert.</p>
                        </div>
                      </div>
                      <span className={`text-[11px] px-2.5 py-0.5 rounded-full shrink-0 ${notifyEmails.trim() ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>
                        • {notifyEmails.trim() || 'Optional: add recipient email'}
                      </span>
                    </button>
                    {openNotifRow === 'email' && (
                      <input
                        value={notifyEmails}
                        onChange={(e) => { setNotifyEmails(e.target.value); touchSaved(); }}
                        placeholder="team@neqtra.com, owner@neqtra.com"
                        className="mt-3 w-full h-9 rounded-xl border border-zinc-200 px-3 text-xs"
                      />
                    )}
                  </div>
                  <div className="p-4 sm:px-5">
                    <button
                      type="button"
                      onClick={() => setOpenNotifRow(openNotifRow === 'slack' ? null : 'slack')}
                      className="w-full flex items-center justify-between gap-4 text-left"
                    >
                      <div className="flex items-start gap-3">
                        <ProviderBrandIcon id="slack" className="h-4 w-4 mt-0.5 shrink-0" />
                        <div>
                          <p className="text-xs font-semibold text-zinc-900">Slack</p>
                          <p className="text-[11px] text-zinc-500">Post drafts and booked meetings to Slack with 1-click Approve &amp; Send / Reject actions.</p>
                        </div>
                      </div>
                      <span className={`text-[11px] px-2.5 py-0.5 rounded-full shrink-0 ${slackWebhookUrl.trim() ? 'bg-emerald-50 text-emerald-700' : 'bg-zinc-100 text-zinc-700'}`}>
                        {slackWebhookUrl.trim() ? '• Webhook configured' : 'Configure Slack'}
                      </span>
                    </button>
                    {openNotifRow === 'slack' && (
                      <div className="mt-3 space-y-2.5">
                        <div className="flex items-center gap-2">
                          <input
                            value={slackWebhookUrl}
                            onChange={(e) => { setSlackWebhookUrl(e.target.value); touchSaved(); }}
                            placeholder="https://hooks.slack.com/services/T.../B.../..."
                            className="flex-1 h-9 rounded-xl border border-zinc-200 px-3 text-xs"
                          />
                          <Button
                            size="sm"
                            variant="secondary"
                            type="button"
                            loading={testSlackMut.isPending}
                            onClick={() => testSlackMut.mutate()}
                            className="h-9 rounded-xl text-xs shrink-0"
                          >
                            Send test
                          </Button>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
                          <span>
                            Or connect a Slack Bot App in{' '}
                            <button
                              type="button"
                              onClick={() => navigate('/app/integrations')}
                              className="font-semibold text-zinc-900 underline underline-offset-2"
                            >
                              Integrations
                            </button>{' '}
                            for interactive Approve &amp; Send buttons.
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* CRM */}
                <div className="p-5 rounded-2xl border border-zinc-200 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <Globe className="h-4 w-4 text-zinc-700 mt-0.5 shrink-0" />
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-zinc-900">CRM</p>
                        {crmStatusQuery.data?.connected && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 text-[10.5px] font-semibold">
                            <CheckCircle2 className="h-3 w-3" />
                            {crmStatusQuery.data.crms.map((c) => c.provider).join(', ')} connected ·{' '}
                            {crmStatusQuery.data.syncedContacts} synced
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-500 mt-0.5">
                        Auto-pushes qualified leads and booked meetings into HubSpot, Salesforce, Pipedrive, or GoHighLevel.
                      </p>
                    </div>
                  </div>
                  <Button size="sm" variant="secondary" type="button" onClick={() => navigate('/app/integrations')}>
                    {crmStatusQuery.data?.connected ? 'Manage CRM' : 'Configure CRM'}
                  </Button>
                </div>

                {/* Ready banner */}
                <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                  <Check className="h-4 w-4 shrink-0" />
                  <span>
                    <strong>Ready to launch:</strong> Your inbox agent is configured and ready to go live.
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Pinned Modal Footer */}
        <div className="shrink-0 bg-white/95 backdrop-blur-md border-t border-[var(--cb-line,rgba(20,32,42,0.09))] px-5 sm:px-6 py-3.5 flex items-center justify-between gap-4">
          <span className="text-xs text-[var(--cb-muted,#4c5a65)]">
            Step <strong className="text-[var(--cb-text,#14202a)]">{step}</strong> of 6 · Last saved{' '}
            {secondsAgo < 60 ? `${secondsAgo}s ago` : `${Math.floor(secondsAgo / 60)}m ago`}
          </span>
          <div className="flex items-center gap-2.5">
            <Button
              size="sm"
              variant="secondary"
              type="button"
              onClick={() => (step === 1 ? onClose() : setStep((s) => Math.max(1, s - 1)))}
              className="rounded-full px-4 h-9"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {step === 1 ? 'Cancel' : 'Back'}
            </Button>
            {step < 6 ? (
              <Button
                size="sm"
                type="button"
                disabled={!canContinue}
                onClick={() => setStep((s) => Math.min(6, s + 1))}
                className="rounded-full px-5 h-9 bg-[var(--cb-pill,#14202a)] hover:opacity-90 text-[var(--cb-on-pill,#f3f7f8)] border-0"
              >
                Continue <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            ) : (
              <Button
                size="sm"
                type="button"
                loading={launchMutation.isPending}
                onClick={() => launchMutation.mutate()}
                className="rounded-full px-5 h-9 bg-emerald-600 hover:bg-emerald-700 text-white border-0 shadow-sm"
              >
                <Send className="h-3.5 w-3.5" /> Launch agent
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
