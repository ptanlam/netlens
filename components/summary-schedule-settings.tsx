"use client";

import * as React from "react";
import { toast } from "sonner";
import { saveSummarySchedule } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { needsClose, SUMMARY_DAYS, type SummarySchedule } from "@/lib/market-summary";

const DAYS_LABEL: Record<SummarySchedule["days"], string> = {
  trading: "Trading days",
  daily: "Every day",
  off: "Never",
};

/** What the picked schedule does that its two fields don't say. */
function hint(s: SummarySchedule) {
  if (s.days === "off") return "Nothing is written by itself. Press Summarize on the dashboard when you want one.";
  if (s.days === "daily") return "Weekends and holidays included, with the news since the last trading session.";
  return needsClose(s)
    ? "Skips weekends and holidays. It waits for the day's closing prices, so it can come a little after this time."
    : "Skips weekends, but not holidays: before the market closes at 14:45 there's no telling whether it opened.";
}

/** Settings → AI summary: when the market summary is written by itself. */
export function SummaryScheduleSettings({ schedule: saved }: { schedule: SummarySchedule }) {
  const [schedule, setSchedule] = React.useState(saved);
  const [pending, startTransition] = React.useTransition();

  const save = () =>
    startTransition(async () => {
      const res = await saveSummarySchedule(schedule);
      if (res.ok) toast.success(res.message);
      else toast.error(res.message);
    });

  return (
    <div className="card-surface panel-body">
      <div className="text-body-lg font-semibold tracking-[-0.01em]">Schedule</div>
      <div className="mt-1 max-w-[760px] text-body-sm text-muted-foreground">
        When the market summary is written by itself. If today&apos;s time has already passed and
        none was written since, one is written within a minute or so of saving.
      </div>

      <div className="mt-5 grid max-w-[420px] grid-cols-2 gap-3">
        <div className="grid gap-2">
          <Label htmlFor="summary-days">Days</Label>
          <Select value={schedule.days} onValueChange={(v) => v != null && setSchedule({ ...schedule, days: v as SummarySchedule["days"] })}>
            <SelectTrigger id="summary-days" className="w-full">
              <SelectValue>{DAYS_LABEL[schedule.days]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {SUMMARY_DAYS.map((d) => <SelectItem key={d} value={d}>{DAYS_LABEL[d]}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        {schedule.days !== "off" && (
          <div className="grid gap-2">
            <Label htmlFor="summary-time">Time (Vietnam)</Label>
            <Input
              id="summary-time"
              type="time"
              value={schedule.time}
              onChange={(e) => setSchedule({ ...schedule, time: e.target.value })}
            />
          </div>
        )}
      </div>
      <p className="mt-2 max-w-[620px] text-caption text-muted-foreground">{hint(schedule)}</p>

      <Button type="button" size="sm" className="mt-4" disabled={pending} onClick={save}>
        {pending ? "Saving…" : "Save"}
      </Button>
    </div>
  );
}
