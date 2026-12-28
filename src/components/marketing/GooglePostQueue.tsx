"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { zonedDateTimeInputValue } from "@/lib/datetime/zoned";

type Post = {
  id: string;
  scheduledAt: string;
  summary: string;
  status: "SCHEDULED" | "PUBLISHING" | "FAILED";
  error: string | null;
  photoId: string | null;
};

export function useGoogleSchedule(onPublished: () => Promise<void>) {
  const [posts, setPosts] = useState<Post[]>([]);
  const [zone, setZone] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const version = useRef(0);
  const change = useCallback(async (method: "GET" | "POST" | "DELETE" | "PATCH", body?: object) => {
    const id = ++version.current;
    const res = await fetch("/api/marketing/google-business/scheduled-posts", {
      method, cache: "no-store", headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify({ ...body, zone }) : undefined,
    });
    if (res.status === 403 && method === "GET") return;
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not update Google posts");
    if (method === "GET" && id !== version.current) return;
    setZone(data.zone);
    setUnavailable(false);
    setPosts(data.posts);
    return data.posts as Post[];
  }, [zone]);

  const reload = useCallback(async () => {
    try {
      return await change("GET");
    } catch {
      setUnavailable(true);
    }
  }, [change]);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    if (!posts.some(p => p.status !== "FAILED")) return;
    const timer = setInterval(async () => {
      if (document.hidden) return;
      const latest = await reload();
      if (latest && posts.some(p => !latest.some(item => item.id === p.id))) await onPublished();
    }, 60_000);
    return () => clearInterval(timer);
  }, [posts, reload, onPublished]);
  return { posts, zone, unavailable, change, reload };
}

export function GoogleQueue({ schedule }: { schedule: ReturnType<typeof useGoogleSchedule> }) {
  const { posts, zone, unavailable, change, reload } = schedule;
  const [editing, setEditing] = useState("");
  const [time, setTime] = useState("");
  const [busy, setBusy] = useState(false);
  async function update(post: Post, remove = false) {
    if (remove && post.status === "SCHEDULED" && !window.confirm("Cancel this scheduled Google post?")) return;
    setBusy(true);
    try {
      await change(remove ? "DELETE" : "PATCH", { id: post.id, time });
      setEditing("");
      toast.success(remove ? "Removed from queue" : "Post rescheduled");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update post");
      await reload();
    } finally { setBusy(false); }
  }
  if (!zone && !unavailable) return null;
  return <section className="rounded-lg border p-3 text-sm">
    <div className="flex items-center justify-between">
      <h3 className="font-medium">Scheduled Google posts · {zone}</h3>
      <Button type="button" size="sm" variant="ghost" onClick={() => void reload()}>Refresh</Button>
    </div>
    {unavailable ? <p role="alert">Could not refresh the queue. Check again before scheduling.</p>
      : !posts.length && <p className="text-muted-foreground">No posts scheduled.</p>}
    {posts.map(post => <article key={post.id} className="mt-2 space-y-2 border-t pt-3">
      <p className="font-medium">{new Date(post.scheduledAt).toLocaleString("en-US", {
        timeZone: zone, dateStyle: "medium", timeStyle: "short",
      })}{post.photoId && " · Photo attached"}{post.status === "PUBLISHING" && " · Publishing…"}</p>
      <p className="whitespace-pre-wrap break-words">{post.summary}</p>
      {post.error && <p className="text-destructive">{post.error}</p>}
      {post.status !== "PUBLISHING" && <div className="flex flex-wrap items-center gap-2">
        {post.status === "SCHEDULED" && (editing === post.id ? <>
          <input type="datetime-local" aria-label="New publication time" className="rounded border bg-transparent p-2"
            value={time} onChange={e => setTime(e.target.value)} />
          <Button type="button" size="sm" disabled={busy || !time} onClick={() => void update(post)}>Save time</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing("")}>Discard</Button>
        </> : <Button type="button" size="sm" variant="outline" onClick={() => {
          setEditing(post.id); setTime(zonedDateTimeInputValue(post.scheduledAt, zone));
        }}>Reschedule</Button>)}
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void update(post, true)}>
          {post.status === "FAILED" ? "Dismiss" : "Cancel post"}
        </Button>
      </div>}
    </article>)}
  </section>;
}
