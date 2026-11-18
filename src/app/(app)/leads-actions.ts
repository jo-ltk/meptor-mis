"use server"

import { asc, eq } from "drizzle-orm"
import { z } from "zod"
import { getDb } from "@/db"
import * as s from "@/db/schema"
import { runAction } from "@/lib/api"
import { requirePermission } from "@/lib/session"

/** Lead details + stage history (for the side sheet on the lead pages). */
export async function getLeadDetail(id: string) {
  return runAction(async () => {
    await requirePermission("reports:view")
    const leadId = z.uuid().parse(id)
    const db = getDb()
    const [lead] = await db.select().from(s.leads).where(eq(s.leads.id, leadId))
    if (!lead) throw new Error("not found")
    const [stage] = await db.select({ label: s.stageDefinitions.label }).from(s.stageDefinitions).where(eq(s.stageDefinitions.id, lead.stageId))
    const [hr] = await db.select().from(s.hrServiceLeads).where(eq(s.hrServiceLeads.leadId, leadId))
    const events = await db
      .select({ date: s.leadStageEvents.eventDate, from: s.leadStageEvents.observedFrom, source: s.leadStageEvents.eventSource, stage: s.stageDefinitions.label })
      .from(s.leadStageEvents)
      .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leadStageEvents.stageId))
      .where(eq(s.leadStageEvents.leadId, leadId))
      .orderBy(asc(s.leadStageEvents.eventDate), asc(s.leadStageEvents.id))
    const snaps = await db
      .select({ asOf: s.leadSnapshots.asOf, stage: s.stageDefinitions.label })
      .from(s.leadSnapshots)
      .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leadSnapshots.stageId))
      .where(eq(s.leadSnapshots.leadId, leadId))
      .orderBy(asc(s.leadSnapshots.asOf))
    return {
      lead: {
        id: lead.id,
        leadType: lead.leadType,
        externalId: lead.externalId,
        name: lead.name,
        enquiryDate: lead.enquiryDate,
        stage: stage?.label ?? null,
        contactPerson: lead.contactPerson,
        phone: lead.phone,
        email: lead.email,
        location: lead.location,
        assignedTo: lead.assignedTo,
        jobRole: lead.jobRole,
        positionsRequired: lead.positionsRequired,
        paymentModel: lead.paymentModel,
        feeDiscussion: lead.feeDiscussion,
        nonConversionReason: lead.nonConversionReason,
        notes: lead.notes,
        milestoneDates: lead.milestoneDates,
        extra: lead.extra,
        hr: hr ?? null,
      },
      events,
      snapshots: snaps,
    }
  })
}
