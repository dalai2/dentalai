import axios, { AxiosInstance } from "axios";
import { config } from "../config";
import { LeadQualification } from "../types";

// ─── GHL REST Client ──────────────────────────────────────────────────────────

class GHLClient {
  private http: AxiosInstance;

  constructor() {
    this.http = axios.create({
      baseURL: config.ghl.apiBase,
      headers: {
        Authorization: `Bearer ${config.ghl.apiKey}`,
        Version: "2021-07-28",
        "Content-Type": "application/json",
      },
    });
  }

  // ── Contact ────────────────────────────────────────────────────────────────

  async getContact(contactId: string) {
    const { data } = await this.http.get(`/contacts/${contactId}`);
    return data.contact;
  }

  /**
   * Move a contact to a pipeline stage after the call.
   */
  async updateContactStage(contactId: string, stageId: string): Promise<void> {
    await this.http.put(`/contacts/${contactId}`, {
      customFields: [{ id: "pipeline_stage", value: stageId }],
    });
  }

  /**
   * Tag a contact as DNC when they opt out during the call.
   */
  async tagContactDnc(contactId: string): Promise<void> {
    await this.http.post(`/contacts/${contactId}/tags`, { tags: ["dnc"] });
  }

  // ── Notes ─────────────────────────────────────────────────────────────────

  /**
   * Write a structured call note so the human team can review the AI session.
   */
  async addCallNote(contactId: string, qualification: LeadQualification): Promise<void> {
    const lines: string[] = [
      `📞 AI Qualification Call — ${new Date().toLocaleString()}`,
      "",
      `Chief complaint : ${qualification.chiefComplaint ?? "not captured"}`,
      `Pain level      : ${qualification.painLevel !== undefined ? `${qualification.painLevel}/10` : "not captured"}`,
      `Insurance       : ${qualification.insurance ?? "not captured"}`,
      `Preferred slot  : ${qualification.preferredSlot ?? "not captured"}`,
      `Urgency         : ${qualification.urgency}`,
      "",
    ];

    if (qualification.escalated) {
      lines.push(`⚠️  ESCALATED — ${qualification.escalationReason}`);
      lines.push("");
    }

    if (qualification.conversationSummary) {
      lines.push("Summary:", qualification.conversationSummary);
    }

    await this.http.post(`/contacts/${contactId}/notes`, {
      body: lines.join("\n"),
      userId: "ai-assistant",
    });
  }

  // ── Appointments ───────────────────────────────────────────────────────────

  /**
   * Book an appointment in GHL if a preferred slot was collected.
   */
  async createAppointment(
    contactId: string,
    qualification: LeadQualification,
    calendarId: string
  ): Promise<string | null> {
    if (!qualification.preferredSlot) return null;

    const startTime = new Date(qualification.preferredSlot);
    const endTime = new Date(startTime.getTime() + 30 * 60 * 1000); // 30-min slot

    const { data } = await this.http.post("/appointments", {
      calendarId,
      locationId: config.ghl.locationId,
      contactId,
      startTime: startTime.toISOString(),
      endTime: endTime.toISOString(),
      title: `AI Qualified — ${qualification.chiefComplaint ?? "Dental Inquiry"}`,
      notes: qualification.conversationSummary ?? "",
    });

    return data.appointment?.id ?? null;
  }

  // ── Convenience: full post-call update ────────────────────────────────────

  /**
   * Single call that writes a note, updates pipeline stage, and optionally
   * books an appointment. Call this at the end of every AI session.
   */
  async postCallUpdate(
    qualification: LeadQualification,
    calendarId?: string
  ): Promise<void> {
    const { contactId } = qualification;

    await this.addCallNote(contactId, qualification);

    const stageId = qualification.escalated
      ? config.ghl.stageEscalated
      : config.ghl.stageQualified;

    if (stageId) {
      await this.updateContactStage(contactId, stageId);
    }

    if (calendarId && !qualification.escalated) {
      await this.createAppointment(contactId, qualification, calendarId);
    }
  }
}

export const ghlClient = new GHLClient();
