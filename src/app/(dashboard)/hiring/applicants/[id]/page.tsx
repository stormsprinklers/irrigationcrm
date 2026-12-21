"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { toast } from "sonner";
import { ContentArea } from "@/components/layout/ContentArea";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { stageLabel } from "@/lib/hiring/permissions";
import { formatPhoneDisplay } from "@/lib/inbox/phone";

type Applicant = {
  hasPhoto?:boolean;
  canOnboard?:boolean;
  admin?:boolean;
  metadata?:{employeeId?:string;screening?:Record<string,string>;attribution?:Record<string,string>};
  id: string;
  name: string;
  email: string;
  phone: string | null;
  jobSlug: string;
  jobTitle: string | null;
  interest: string | null;
  hardWorkMeaning: string;
  integrityMeaning: string;
  inconvenientServiceExample: string;
  personalGoals: string;
  aiScore: number | null;
  stage: "REJECTED" | "MAYBE" | "GOOD_FIT";
  stageSource: string;
  bookingInviteSentAt: string | null;
  createdAt: string;
  booking: {
    id: string;
    startAt: string;
    endAt: string;
    status: string;
    manager: { id: string; name: string } | null;
  } | null;
};

const STAGES: Array<Applicant["stage"]> = ["GOOD_FIT", "MAYBE", "REJECTED"];

export default function HiringApplicantDetailPage() {
  const params = useParams<{ id: string }>();
  const [applicant, setApplicant] = useState<Applicant | null>(null);
  const [showPhoto,setShowPhoto]=useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/hiring/applicants/${params.id}`);
      if (!res.ok) {
        toast.error("Applicant not found");
        setApplicant(null);
        return;
      }
      setApplicant(await res.json());
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function setStage(stage: Applicant["stage"]) {
    if (!applicant) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/hiring/applicants/${applicant.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage }),
      });
      if (!res.ok) {
        toast.error("Failed to update");
        return;
      }
      await load();
      toast.success(`Moved to ${stageLabel(stage)}`);
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <ContentArea>
        <p className="text-sm text-muted-foreground">Loading…</p>
      </ContentArea>
    );
  }

  if (!applicant) {
    return (
      <ContentArea>
        <p className="text-sm text-muted-foreground">Applicant not found.</p>
        <Button asChild variant="outline" className="mt-3">
          <Link href="/hiring">Back to applicants</Link>
        </Button>
      </ContentArea>
    );
  }

  const tags=applicant.metadata?.attribution;
  const checks=applicant.metadata?.screening;
  const employeeRole=applicant.jobSlug.includes("install")?"INSTALLER":applicant.jobSlug.includes("dispatcher")?"CSR":applicant.jobSlug.includes("manager")&&applicant.admin?"MANAGER":"TECH";
  return (
    <ContentArea className="max-w-3xl">
      <PageHeader
        breadcrumb={["Hiring", "Applicants", applicant.name]}
        title={applicant.name}
        subtitle={applicant.jobTitle || applicant.jobSlug}
        actions={
          <div className="flex flex-wrap gap-2">
            {STAGES.map((stage) => (
              <Button
                key={stage}
                type="button"
                size="sm"
                variant={applicant.stage === stage ? "default" : "outline"}
                disabled={busy || applicant.stage === stage}
                onClick={() => void setStage(stage)}
              >
                {stageLabel(stage)}
              </Button>
            ))}
          </div>
        }
      />

      <section className="my-5 space-y-3 rounded-xl bg-white p-5 shadow-sm">
        <h2 className="font-semibold">Application details</h2>
        {checks && <p>Background check · {checks.background} · Drug test · {checks.drug} · Valid license · {checks.driver} · Speaks English · {checks.english}</p>}
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          {["source","medium","campaign","term","content","sourceBucket","landingPage"].map(k=>{
            const value=tags?.["utm_"+k]??tags?.[k];
            return typeof value==="string"&&value?<div key={k} className="break-words"><dt className="font-medium">{["sourceBucket","landingPage"].includes(k)?(k==="sourceBucket"?"Channel":"Landing page"):"utm_"+k}</dt><dd>{value.split("?")[0]}</dd></div>:null;
          })}
        </dl>
        {applicant.hasPhoto && <><Button variant="outline" onClick={()=>setShowPhoto(!showPhoto)}>{showPhoto?"Hide":"View"} driver’s license</Button>
          {showPhoto && <img src={"/api/hiring/applicants/"+applicant.id+"/license"} alt="Driver’s license" className="max-h-96 w-full object-contain" />}</>}
        {applicant.metadata?.employeeId?<p>Employee profile created</p>:applicant.canOnboard&&applicant.stage!=="REJECTED"&&
          <form className="flex flex-wrap items-center gap-3" onSubmit={async e=>{
            e.preventDefault();
            const role=new FormData(e.currentTarget).get("role");
            if(!confirm("Create an active "+role+" employee profile for "+applicant.name+"? The license photo will be deleted. No welcome message will be sent."))return;
            setBusy(true);
            try{
              const r=await fetch("/api/hiring/applicants/"+applicant.id+"/employee",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({role})});
              if(!r.ok){toast.error((await r.json()).error);return}
              setShowPhoto(false);await load();toast.success("Employee profile created");
            }finally{setBusy(false)}
          }}>
          <label>Employee role <select className="rounded-lg border p-2" name="role" defaultValue={employeeRole}>
            {["TECH","INSTALLER","CSR","SALES",...(applicant.admin?["MANAGER"]:[])].map(r=><option key={r}>{r}</option>)}
          </select></label><Button disabled={busy}>Create employee profile</Button></form>}
      </section>
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <span
          className={cn(
            "rounded border px-2 py-1 font-mono text-sm",
            applicant.aiScore != null && applicant.aiScore >= 10
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : applicant.aiScore != null && applicant.aiScore >= 6
                ? "border-amber-200 bg-amber-50 text-amber-900"
                : "border-border bg-muted text-muted-foreground"
          )}
        >
          Score {applicant.aiScore != null ? `${applicant.aiScore}/12` : "pending"}
        </span>
        <span className="text-sm text-muted-foreground">
          Stage: {stageLabel(applicant.stage)} ({applicant.stageSource.toLowerCase()})
        </span>
      </div>

      <section className="mb-6 space-y-2 rounded-lg border border-border bg-white p-4 text-sm">
        <p>
          <span className="text-muted-foreground">Email:</span> {applicant.email}
        </p>
        <p>
          <span className="text-muted-foreground">Phone:</span>{" "}
          {applicant.phone ? formatPhoneDisplay(applicant.phone) : "—"}
        </p>
        <p>
          <span className="text-muted-foreground">Applied:</span>{" "}
          {new Date(applicant.createdAt).toLocaleString()}
        </p>
        {applicant.bookingInviteSentAt ? (
          <p>
            <span className="text-muted-foreground">Screen invite sent:</span>{" "}
            {new Date(applicant.bookingInviteSentAt).toLocaleString()}
          </p>
        ) : null}
        {applicant.booking ? (
          <p>
            <span className="text-muted-foreground">Phone screen:</span>{" "}
            {new Date(applicant.booking.startAt).toLocaleString()}
            {applicant.booking.manager ? ` with ${applicant.booking.manager.name}` : ""}
          </p>
        ) : null}
      </section>

      {applicant.interest ? (
        <AnswerBlock title="Why interested" body={applicant.interest} />
      ) : null}
      <AnswerBlock title="What does hard work mean to you?" body={applicant.hardWorkMeaning} />
      <AnswerBlock
        title="What was a time when you served someone when it was inconvenient?"
        body={applicant.inconvenientServiceExample}
      />
      <AnswerBlock title="What does it mean to have integrity?" body={applicant.integrityMeaning} />
      <AnswerBlock
        title="What personal goals are you currently working on?"
        body={applicant.personalGoals}
      />
    </ContentArea>
  );
}

function AnswerBlock({ title, body }: { title: string; body: string }) {
  return (
    <section className="mb-4 rounded-lg border border-border bg-white p-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="mt-2 whitespace-pre-wrap text-sm text-foreground/90">{body}</p>
    </section>
  );
}
