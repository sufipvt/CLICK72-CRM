import { ArrowLeft, Mail, MapPin, Phone } from "lucide-react";
import { Link, useParams } from "react-router";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useCurrentMembership } from "@/features/auth/use-can";
import { LeadStatusBadge } from "@/features/leads/LeadStatusBadge";
import { type Lead, useLead } from "@/features/leads/leads-api";
import { ApiHttpError, parseApiError } from "@/lib/api-error";
import { formatBusinessDate } from "@/lib/date";
import { useDocumentTitle } from "@/lib/use-document-title";

interface PhoneRowProps {
  label: string;
  phone: Lead["phone"];
}

function PhoneRow({ label, phone }: PhoneRowProps) {
  const dialHref = `tel:${phone.e164 ?? phone.raw}`;
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 py-2 first:pt-0 last:pb-0">
      <div className="min-w-0 space-y-1">
        <p className="text-xs font-medium text-ink-muted">{label}</p>
        <p className="break-all text-sm font-medium text-ink">{phone.e164 ?? phone.raw}</p>
        {!phone.valid ? (
          <p className="text-xs text-ink-muted">This number may be incomplete. Check it before calling.</p>
        ) : null}
      </div>
      <Button variant="outline" asChild className="min-h-11 shrink-0 gap-2">
        <a href={dialHref}>
          <Phone className="h-4 w-4" aria-hidden="true" />
          Call
        </a>
      </Button>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-0.5">
      <dt className="text-xs font-medium text-ink-muted">{label}</dt>
      <dd className="text-sm text-ink break-words">{value}</dd>
    </div>
  );
}

export function LeadDetailPage() {
  const { tenantId = "", leadId = "" } = useParams();
  const currentMembership = useCurrentMembership();
  const leadQuery = useLead(tenantId, leadId);
  const lead = leadQuery.data;

  useDocumentTitle(lead ? `${lead.customerName} · Leads` : "Lead");

  if (leadQuery.isPending) {
    return <LoadingState label="Loading lead details..." />;
  }

  // A malformed id in the URL gets 422 from the server; to the user it's the same as a missing lead.
  const notFound = leadQuery.error instanceof ApiHttpError && [404, 422].includes(leadQuery.error.status);
  if (notFound) {
    return (
      <Card className="mx-auto w-full max-w-md text-center">
        <CardHeader>
          <p className="text-sm font-semibold text-brand-600">404</p>
          <CardTitle className="text-xl">Lead not found</CardTitle>
          <CardDescription>
            We couldn&apos;t find this lead. It may not exist, or it isn&apos;t assigned to you.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex justify-center">
          <Button asChild className="min-h-11">
            <Link to={`/t/${tenantId}/leads`}>All leads</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (leadQuery.isError || !lead) {
    const err = parseApiError(leadQuery.error);
    return (
      <ErrorState
        message={err.message}
        requestId={err.requestId}
        onRetry={() => {
          void leadQuery.refetch();
        }}
      />
    );
  }

  const timeZone = currentMembership?.timezone;
  const locationText = [lead.city, lead.state].filter(Boolean).join(", ") || "—";

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      <div className="space-y-2">
        <Link
          to={`/t/${tenantId}/leads`}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-1 text-sm font-medium text-ink-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          All leads
        </Link>

        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-2xl font-semibold tracking-tight text-ink break-words">{lead.customerName}</h1>
          <span className="rounded-md border border-border bg-surface px-2 py-0.5 font-mono text-xs font-medium text-ink-muted">
            {lead.displayNumber}
          </span>
          <LeadStatusBadge status={lead.status} />
          {lead.possibleDuplicate ? <Badge variant="secondary">Possible duplicate</Badge> : null}
          {lead.archivedAt ? <Badge variant="destructive">Archived</Badge> : null}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Contact</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 divide-y divide-border">
            <PhoneRow label="Phone" phone={lead.phone} />
            {lead.altPhone ? <PhoneRow label="Alternate phone" phone={lead.altPhone} /> : null}

            <div className="space-y-1 pt-3">
              <p className="text-xs font-medium text-ink-muted">Email</p>
              {lead.email ? (
                <a
                  href={`mailto:${lead.email}`}
                  className="inline-flex min-h-11 items-center gap-2 break-all text-sm font-medium text-brand-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-md"
                >
                  <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{lead.email}</span>
                </a>
              ) : (
                <p className="text-sm text-ink">—</p>
              )}
            </div>

            <div className="space-y-1 pt-3">
              <p className="text-xs font-medium text-ink-muted">Location</p>
              <p className="flex items-center gap-1.5 text-sm text-ink">
                <MapPin className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
                <span>{locationText}</span>
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid gap-3 sm:grid-cols-2">
              <DetailRow label="Source" value={lead.source.name} />
              <DetailRow label="Assigned to" value={lead.assignee?.name ?? "Unassigned"} />
              <DetailRow label="Interested in" value={lead.interestedIn || "—"} />
              <DetailRow label="Enquiries" value={String(lead.enquiryCount)} />
              <DetailRow label="Last enquiry" value={formatBusinessDate(lead.lastEnquiryAt, timeZone, true)} />
              <DetailRow
                label="Next follow-up"
                value={lead.nextFollowUpAt ? formatBusinessDate(lead.nextFollowUpAt, timeZone, true) : "None yet"}
              />
              <DetailRow label="Created" value={formatBusinessDate(lead.createdAt, timeZone, true)} />
              <DetailRow label="Last updated" value={formatBusinessDate(lead.updatedAt, timeZone, true)} />
            </dl>

            <div className="border-t border-border pt-3 space-y-1">
              <p className="text-xs font-medium text-ink-muted">Enquiry message</p>
              <p className="whitespace-pre-wrap break-words text-sm text-ink">{lead.message || "—"}</p>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {(["Activity", "Follow-ups", "Enquiries"] as const).map((section) => (
          <Card key={section}>
            <CardHeader>
              <CardTitle className="text-base">{section}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-ink-muted">Coming soon</p>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
