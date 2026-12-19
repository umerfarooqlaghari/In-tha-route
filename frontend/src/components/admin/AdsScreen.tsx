"use client";

/* eslint-disable @next/next/no-img-element -- ad images come from the API, any size */
import { motion } from "motion/react";
import {
  CalendarClock,
  Film,
  ImagePlus,
  Link2,
  MapPin,
  Megaphone,
  Pencil,
  Plus,
  Power,
  Search,
  Smartphone,
  Trash2,
  Upload,
  UserRound,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Badge, Button, Card, ConfirmDialog, EmptyState, Modal, Segmented, Skeleton } from "@/components/ui";
import { Field } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { API_URL, api, errorMessage, uploadFile } from "@/lib/api";
import { cn } from "@/lib/format";
import type { Ad, AdPlacement, AdUser } from "@/lib/types";

type Filter = "all" | Ad["status"];

const STATUS: Record<Ad["status"], { label: string; tone: "success" | "info" | "neutral" | "warning" }> = {
  live: { label: "Live", tone: "success" },
  scheduled: { label: "Scheduled", tone: "info" },
  ended: { label: "Ended", tone: "neutral" },
  inactive: { label: "Deactivated", tone: "warning" },
};

const ROLE_NAMES: Record<AdPlacement["role"], string> = { restaurant: "Merchant app", driver: "Driver app" };

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** For <input type="datetime-local">: the local time as "2026-12-16T14:30". */
const toLocalInput = (iso: string | Date) => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** The chosen screens in words, per app: "Driver app: Order pool, Earnings". */
function placesText(keys: string[], placements: AdPlacement[]) {
  return (["restaurant", "driver"] as const)
    .map((role) => {
      const all = placements.filter((p) => p.role === role);
      const chosen = all.filter((p) => keys.includes(p.key));
      if (!chosen.length) return null;
      return `${ROLE_NAMES[role]}: ${chosen.length === all.length ? "all screens" : chosen.map((p) => p.label).join(", ")}`;
    })
    .filter(Boolean) as string[];
}

export function AdsScreen() {
  const toast = useToast();
  const [data, setData] = useState<{ ads: Ad[]; placements: AdPlacement[] } | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [editing, setEditing] = useState<Ad | "new" | null>(null);
  const [deleting, setDeleting] = useState<Ad | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api<{ ads: Ad[]; placements: AdPlacement[] }>("admin", "GET", "/api/admin/ads"));
    } catch (err) {
      toast({ tone: "error", title: "Couldn’t load the ads", body: errorMessage(err) });
    }
  }, [toast]);

  useEffect(() => {
    // Loading from the API is the external system this effect syncs with.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const replace = (ad: Ad) =>
    setData((d) => d && { ...d, ads: d.ads.some((a) => a.id === ad.id) ? d.ads.map((a) => (a.id === ad.id ? ad : a)) : [ad, ...d.ads] });

  const toggle = async (ad: Ad) => {
    try {
      const res = await api<{ ad: Ad }>("admin", "PATCH", `/api/admin/ads/${ad.id}`, { isActive: !ad.isActive });
      replace(res.ad);
      toast({ tone: "success", title: res.ad.isActive ? "Ad activated" : "Ad deactivated" });
    } catch (err) {
      toast({ tone: "error", title: "Couldn’t change the ad", body: errorMessage(err) });
    }
  };

  const remove = async (ad: Ad) => {
    try {
      await api("admin", "DELETE", `/api/admin/ads/${ad.id}`);
      setData((d) => d && { ...d, ads: d.ads.filter((a) => a.id !== ad.id) });
      toast({ tone: "success", title: "Ad deleted" });
    } catch (err) {
      toast({ tone: "error", title: "Couldn’t delete the ad", body: errorMessage(err) });
    }
  };

  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: 0, live: 0, scheduled: 0, ended: 0, inactive: 0 };
    for (const a of data?.ads ?? []) {
      c.all += 1;
      c[a.status] += 1;
    }
    return c;
  }, [data]);

  if (!data) {
    return (
      <div className="grid gap-5 md:grid-cols-2 2xl:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-80 rounded-3xl" />
        ))}
      </div>
    );
  }

  const shown = data.ads.filter((a) => filter === "all" || a.status === filter);

  return (
    <div className="space-y-5">
      <Card className="p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <Segmented<Filter>
            value={filter}
            onChange={setFilter}
            size="sm"
            className="overflow-x-auto"
            options={(["all", "live", "scheduled", "ended", "inactive"] as Filter[]).map((f) => ({
              value: f,
              label: <span className="whitespace-nowrap">{`${f === "all" ? "All" : STATUS[f].label} · ${counts[f]}`}</span>,
            }))}
          />
          <Button icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>
            New ad
          </Button>
        </div>
      </Card>

      {shown.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Megaphone className="size-6" />}
            title={data.ads.length ? "No ads here" : "No ads yet"}
            body={
              data.ads.length
                ? "Try another filter."
                : "Upload an image or video and choose which app screens it appears on."
            }
          />
        </Card>
      ) : (
        <div className="grid gap-5 md:grid-cols-2 2xl:grid-cols-3">
          {shown.map((ad, i) => (
            <motion.div
              key={ad.id}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: Math.min(i * 0.04, 0.3) }}
            >
              <Card className={cn("flex h-full flex-col overflow-hidden", !ad.isActive && "opacity-75")}>
                <div className="relative aspect-[3/1] bg-surface-alt">
                  <AdMedia ad={ad} />
                  <div className="absolute top-3 left-3">
                    <Badge tone={STATUS[ad.status].tone} dot>
                      {STATUS[ad.status].label}
                    </Badge>
                  </div>
                </div>
                <div className="flex flex-1 flex-col p-5">
                  <p className="truncate text-[17px] font-extrabold text-ink">{ad.title}</p>
                  <div className="mt-3 space-y-2 text-[13px] text-ink-2">
                    <p className="flex items-start gap-2">
                      <CalendarClock className="mt-0.5 size-4 shrink-0 text-ink-3" />
                      <span>
                        {when(ad.startsAt)} → {ad.endsAt ? when(ad.endsAt) : "no end"}
                      </span>
                    </p>
                    <p className="flex items-start gap-2">
                      <MapPin className="mt-0.5 size-4 shrink-0 text-ink-3" />
                      <span>{areasText(ad.areas)}</span>
                    </p>
                    <p className="flex items-start gap-2">
                      <UserRound className="mt-0.5 size-4 shrink-0 text-ink-3" />
                      <span className="truncate">{ad.user ? `${ad.user.name} (${ad.user.email})` : "Everyone"}</span>
                    </p>
                    <p className="flex items-start gap-2">
                      <Link2 className="mt-0.5 size-4 shrink-0 text-ink-3" />
                      {ad.claimUrl ? (
                        <a href={ad.claimUrl} target="_blank" rel="noopener noreferrer" className="truncate text-brand hover:underline">
                          {ad.claimUrl.replace(/^https?:\/\//, "")}
                        </a>
                      ) : (
                        <span>No claim link · “No thanks” only</span>
                      )}
                    </p>
                    <div className="flex items-start gap-2">
                      <Smartphone className="mt-0.5 size-4 shrink-0 text-ink-3" />
                      <div className="space-y-0.5">
                        {placesText(ad.placements, data.placements).map((t) => (
                          <p key={t}>{t}</p>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="mt-auto flex gap-2 pt-5">
                    <Button size="sm" variant="secondary" icon={<Pencil className="size-4" />} className="flex-1" onClick={() => setEditing(ad)}>
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant={ad.isActive ? "ghost" : "success"}
                      icon={<Power className="size-4" />}
                      className={cn("flex-1", ad.isActive && "ring-1 ring-line")}
                      onClick={() => toggle(ad)}
                    >
                      {ad.isActive ? "Deactivate" : "Activate"}
                    </Button>
                    <Button size="sm" variant="ghost" aria-label="Delete ad" className="ring-1 ring-line" onClick={() => setDeleting(ad)}>
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </div>
              </Card>
            </motion.div>
          ))}
        </div>
      )}

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing === "new" ? "New ad" : "Edit ad"}
        subtitle="Shown as a banner at the top of the app screens you choose."
        width="max-w-2xl"
      >
        {editing && (
          <AdForm
            key={editing === "new" ? "new" : editing.id}
            ad={editing === "new" ? null : editing}
            placements={data.placements}
            onSaved={(ad) => {
              replace(ad);
              setEditing(null);
            }}
          />
        )}
      </Modal>

      <ConfirmDialog
        open={!!deleting}
        title={`Delete “${deleting?.title ?? ""}”?`}
        body="It is removed from the apps straight away, with its image or video. To pause it instead, deactivate it."
        confirmLabel="Delete"
        onConfirm={() => (deleting ? remove(deleting) : undefined)}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}

function AdMedia({ ad, src }: { ad: Pick<Ad, "mediaType" | "mediaUrl">; src?: string }) {
  const url = src ?? `${API_URL}${ad.mediaUrl}`;
  return ad.mediaType === "video" ? (
    <video src={url} className="size-full object-cover" muted loop autoPlay playsInline />
  ) : (
    <img src={url} alt="" className="size-full object-cover" />
  );
}

/** "Everywhere", or the areas: "Within 5 mi of TW10 6QN, 3 mi of TW9 1DT" and "+2 more" past three. */
function areasText(areas: Ad["areas"]) {
  if (!areas.length) return "Everywhere";
  const shown = areas.slice(0, 3).map((a) => `${a.radiusMiles} mi of ${a.postcode}`);
  const more = areas.length > 3 ? ` +${areas.length - 3} more` : "";
  return `Within ${shown.join(", ")}${more}`;
}

type AreaRow = { key: number; postcode: string; radiusMiles: string };
let areaKey = 0;
const areaRow = (postcode = "", radiusMiles = "5"): AreaRow => ({ key: ++areaKey, postcode, radiusMiles });

type Form = {
  title: string;
  media: { mediaFileId: string | null; mediaType: Ad["mediaType"]; preview: string } | null;
  startsAt: string;
  endsAt: string;
  areas: AreaRow[];
  user: AdUser | Ad["user"];
  placements: string[];
  isActive: boolean;
  claimUrl: string;
};

function AdForm({ ad, placements, onSaved }: { ad: Ad | null; placements: AdPlacement[]; onSaved: (ad: Ad) => void }) {
  const toast = useToast();
  const [form, setForm] = useState<Form>(() => ({
    title: ad?.title ?? "",
    media: ad ? { mediaFileId: null, mediaType: ad.mediaType, preview: `${API_URL}${ad.mediaUrl}` } : null,
    startsAt: toLocalInput(ad?.startsAt ?? new Date()),
    endsAt: ad?.endsAt ? toLocalInput(ad.endsAt) : "",
    areas: (ad?.areas ?? []).map((a) => areaRow(a.postcode, String(a.radiusMiles))),
    user: ad?.user ?? null,
    placements: ad?.placements ?? [],
    isActive: ad?.isActive ?? true,
    claimUrl: ad?.claimUrl ?? "",
  }));
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  const pick = async (file: File | undefined) => {
    if (!file) return;
    const isVideo = file.type.startsWith("video/");
    const max = isVideo ? 30 : 8;
    if (file.size > max * 1024 * 1024) {
      setErrors((e) => ({ ...e, media: `That ${isVideo ? "video" : "image"} is too large. Please use one under ${max} MB.` }));
      return;
    }
    setUploading(true);
    setErrors((e) => ({ ...e, media: "" }));
    try {
      const res = await uploadFile<{ mediaFileId: string; mediaType: Ad["mediaType"] }>("admin", "/api/admin/ads/media", file);
      set("media", { ...res, preview: URL.createObjectURL(file) });
    } catch (err) {
      setErrors((e) => ({ ...e, media: errorMessage(err) }));
    } finally {
      setUploading(false);
    }
  };

  const toggleKey = (key: string) =>
    set("placements", form.placements.includes(key) ? form.placements.filter((k) => k !== key) : [...form.placements, key]);
  const toggleRole = (role: AdPlacement["role"]) => {
    const keys = placements.filter((p) => p.role === role).map((p) => p.key);
    const allOn = keys.every((k) => form.placements.includes(k));
    set("placements", allOn ? form.placements.filter((k) => !keys.includes(k)) : [...new Set([...form.placements, ...keys])]);
  };

  const save = async () => {
    const e: Record<string, string> = {};
    if (!form.title.trim()) e.title = "Give the ad a name.";
    if (!form.media) e.media = "Upload an image or a video.";
    if (!form.startsAt) e.startsAt = "Choose when the ad starts.";
    if (form.endsAt && form.startsAt && new Date(form.endsAt) <= new Date(form.startsAt)) e.endsAt = "The end must be after the publication time.";
    // Rows left without a postcode are ignored; no areas means everywhere.
    const areas = form.areas.filter((a) => a.postcode.trim());
    for (const a of areas) {
      const radius = Number(a.radiusMiles);
      if (!a.radiusMiles || !(radius >= 0.5 && radius <= 200)) e[`area-${a.key}`] = "Between 0.5 and 200 miles.";
    }
    if (!form.placements.length) e.placements = "Choose at least one screen.";
    const link = form.claimUrl.trim();
    if (link && !/^https?:\/\/[^\s/$.?#][^\s]*$/i.test(link)) e.claimUrl = "Enter the full link, starting with https://";
    setErrors(e);
    if (Object.values(e).some(Boolean)) return;

    const body = {
      title: form.title.trim(),
      ...(form.media?.mediaFileId && { mediaFileId: form.media.mediaFileId }),
      startsAt: new Date(form.startsAt).toISOString(),
      endsAt: form.endsAt ? new Date(form.endsAt).toISOString() : null,
      areas: areas.map((a) => ({ postcode: a.postcode.trim(), radiusMiles: Number(a.radiusMiles) })),
      userId: form.user?.id ?? null,
      placements: form.placements,
      isActive: form.isActive,
      claimUrl: link || null,
    };
    setSaving(true);
    try {
      const res = ad
        ? await api<{ ad: Ad }>("admin", "PATCH", `/api/admin/ads/${ad.id}`, body)
        : await api<{ ad: Ad }>("admin", "POST", "/api/admin/ads", body);
      toast({ tone: "success", title: ad ? "Ad saved" : "Ad created" });
      onSaved(res.ad);
    } catch (err) {
      toast({ tone: "error", title: "Couldn’t save the ad", body: errorMessage(err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <Field label="Ad name" placeholder="e.g. Winter fuel discount" value={form.title} maxLength={80} onChange={(e) => set("title", e.target.value)} error={errors.title} />

      {/* Ad design */}
      <div className="space-y-1.5">
        <p className="text-[13px] font-semibold text-ink-2">Ad design</p>
        <label
          className={cn(
            "relative flex aspect-[3/1] cursor-pointer items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed transition",
            errors.media ? "border-brand bg-brand-soft/40" : "border-line-strong hover:border-ink-3",
            form.media && "border-solid"
          )}
        >
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime"
            className="sr-only"
            disabled={uploading}
            onChange={(e) => {
              pick(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          {form.media ? (
            <>
              <AdMedia ad={{ mediaType: form.media.mediaType, mediaUrl: "" }} src={form.media.preview} />
              <span className="absolute right-3 bottom-3 inline-flex items-center gap-1.5 rounded-xl bg-ink/80 px-3 py-1.5 text-[12px] font-semibold text-white">
                <Upload className="size-3.5" /> Replace
              </span>
            </>
          ) : (
            <span className="flex flex-col items-center gap-2 text-center text-ink-3">
              <span className="flex gap-2">
                <ImagePlus className="size-6" />
                <Film className="size-6" />
              </span>
              <span className="text-sm font-semibold text-ink-2">Upload an image or video</span>
              <span className="text-[12px]">JPEG, PNG, WebP or GIF up to 8 MB · MP4 or MOV up to 30 MB</span>
            </span>
          )}
          {uploading && (
            <span className="absolute inset-0 grid place-items-center bg-surface/80 text-sm font-semibold text-ink-2">Uploading…</span>
          )}
        </label>
        <p className={cn("text-[12px]", errors.media ? "text-brand" : "text-ink-3")}>
          {errors.media || "Wide images work best (about 3 : 1). Videos play muted and loop."}
        </p>
      </div>

      {/* Claim offer link */}
      <Field
        label="Claim offer link (optional)"
        type="url"
        inputMode="url"
        placeholder="https://"
        value={form.claimUrl}
        maxLength={2000}
        onChange={(e) => set("claimUrl", e.target.value)}
        error={errors.claimUrl}
        hint="“Claim offer” opens this page in the user’s browser. Empty: the ad shows only “No thanks”."
        icon={<Link2 className="size-4" />}
      />

      {/* Publication time and timing */}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Publication time" type="datetime-local" value={form.startsAt} onChange={(e) => set("startsAt", e.target.value)} error={errors.startsAt} hint="When the ad starts showing." />
        <Field label="End time (optional)" type="datetime-local" value={form.endsAt} onChange={(e) => set("endsAt", e.target.value)} error={errors.endsAt} hint="Leave empty to run until you deactivate it." />
      </div>

      {/* Location: any number of areas, or none for everywhere */}
      <AreasEditor areas={form.areas} errors={errors} onChange={(areas) => set("areas", areas)} />

      <UserPicker value={form.user} onChange={(u) => set("user", u)} />

      {/* Places */}
      <div className="space-y-3">
        <div>
          <p className="text-[13px] font-semibold text-ink-2">Places where the ad will be shown</p>
          <p className={cn("text-[12px]", errors.placements ? "text-brand" : "text-ink-3")}>
            {errors.placements || "Pick screens in the merchant app, the driver app, or both."}
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {(["restaurant", "driver"] as const).map((role) => {
            const list = placements.filter((p) => p.role === role);
            const on = list.filter((p) => form.placements.includes(p.key)).length;
            return (
              <div key={role} className="rounded-2xl border border-line p-4">
                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <span className="text-sm font-bold text-ink">{ROLE_NAMES[role]}</span>
                  <span className="flex items-center gap-2 text-[12px] font-semibold text-ink-3">
                    All screens
                    <input type="checkbox" className="size-4 accent-brand" checked={on === list.length} onChange={() => toggleRole(role)} />
                  </span>
                </label>
                <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2">
                  {list.map((p) => (
                    <label key={p.key} className="flex cursor-pointer items-center gap-2 text-[13px] text-ink-2">
                      <input type="checkbox" className="size-4 accent-brand" checked={form.placements.includes(p.key)} onChange={() => toggleKey(p.key)} />
                      {p.label}
                    </label>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Deactivate */}
      <label className="flex cursor-pointer items-center justify-between gap-4 rounded-2xl bg-surface-alt/70 p-4">
        <span>
          <span className="block text-sm font-bold text-ink">{form.isActive ? "Active" : "Deactivated"}</span>
          <span className="text-[12px] text-ink-3">
            {form.isActive ? "Shown in the apps during its times." : "Saved but hidden from the apps until you activate it."}
          </span>
        </span>
        <input type="checkbox" className="size-5 accent-brand" checked={form.isActive} onChange={(e) => set("isActive", e.target.checked)} />
      </label>

      <Button variant="dark" className="w-full" loading={saving} disabled={uploading} onClick={save}>
        {ad ? "Save changes" : "Create ad"}
      </Button>
    </div>
  );
}

/** The areas an ad is limited to, each a postcode and a radius in miles. None: shown everywhere, to everyone. */
function AreasEditor({ areas, errors, onChange }: { areas: AreaRow[]; errors: Record<string, string>; onChange: (areas: AreaRow[]) => void }) {
  const update = (key: number, patch: Partial<AreaRow>) => onChange(areas.map((a) => (a.key === key ? { ...a, ...patch } : a)));
  return (
    <div className="space-y-3">
      <div>
        <p className="text-[13px] font-semibold text-ink-2">Locations (optional)</p>
        <p className="text-xs text-ink-3">
          {areas.length
            ? "People within the radius of any of these postcodes see the ad."
            : "No locations: the ad is shown everywhere, to everyone. Add postcodes to limit it to those areas."}
        </p>
      </div>
      {areas.map((a, i) => (
        <div key={a.key} className="grid grid-cols-[1fr_8rem_auto] items-start gap-3">
          <Field
            label={`Postcode ${i + 1}`}
            placeholder="e.g. TW10 6QN"
            value={a.postcode}
            onChange={(e) => update(a.key, { postcode: e.target.value.toUpperCase() })}
            icon={<MapPin className="size-4" />}
          />
          <Field
            label="Radius (miles)"
            inputMode="decimal"
            value={a.radiusMiles}
            onChange={(e) => update(a.key, { radiusMiles: e.target.value.replace(/[^0-9.]/g, "") })}
            error={errors[`area-${a.key}`]}
          />
          <button
            type="button"
            className="mt-[30px] rounded-lg p-2.5 text-ink-3 hover:bg-surface-alt hover:text-ink"
            aria-label={`Remove postcode ${i + 1}`}
            onClick={() => onChange(areas.filter((x) => x.key !== a.key))}>
            <X className="size-4" />
          </button>
        </div>
      ))}
      <Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => onChange([...areas, areaRow()])}>
        {areas.length ? "Add another postcode" : "Add a postcode"}
      </Button>
    </div>
  );
}

/** Optional: show the ad to one merchant or driver only. */
function UserPicker({ value, onChange }: { value: Form["user"]; onChange: (u: AdUser | null) => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<AdUser[]>([]);
  const seq = useRef(0);

  useEffect(() => {
    const q = query.trim();
    const n = ++seq.current;
    if (q.length < 2) {
      // Nothing to search for: clear the old results.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setResults([]);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const res = await api<{ users: AdUser[] }>("admin", "GET", `/api/admin/ads/users?q=${encodeURIComponent(q)}`);
        if (n === seq.current) setResults(res.users);
      } catch {
        if (n === seq.current) setResults([]);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [query]);

  if (value) {
    return (
      <div className="space-y-1.5">
        <p className="text-[13px] font-semibold text-ink-2">User (optional)</p>
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-line-strong px-4 py-3">
          <span className="min-w-0">
            <span className="block truncate text-sm font-bold text-ink">{value.name}</span>
            <span className="block truncate text-[12px] text-ink-3">
              {value.email} · {value.role === "restaurant" ? "Merchant" : "Driver"}
            </span>
          </span>
          <button type="button" className="rounded-lg p-1.5 text-ink-3 hover:bg-surface-alt hover:text-ink" aria-label="Show to everyone" onClick={() => onChange(null)}>
            <X className="size-4" />
          </button>
        </div>
        <p className="text-[12px] text-ink-3">Only this person sees the ad.</p>
      </div>
    );
  }

  return (
    <div className="relative">
      <Field label="User (optional)" placeholder="Search a merchant or driver by name or email" value={query} onChange={(e) => setQuery(e.target.value)} icon={<Search className="size-4" />} hint="Empty: everyone who matches the other settings sees it." />
      {results.length > 0 && (
        <div className="absolute top-[4.6rem] right-0 left-0 z-10 max-h-64 overflow-y-auto rounded-2xl border border-line bg-surface p-1 shadow-xl">
          {results.map((u) => (
            <button
              key={u.id}
              type="button"
              className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left hover:bg-surface-alt"
              onClick={() => {
                onChange(u);
                setQuery("");
              }}
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-ink">{u.name}</span>
                <span className="block truncate text-[12px] text-ink-3">{u.email}</span>
              </span>
              <Badge tone={u.role === "restaurant" ? "info" : "brand"}>{u.role === "restaurant" ? "Merchant" : "Driver"}</Badge>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
