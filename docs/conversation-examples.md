# Example Conversations

These transcripts show how Nova handles three key scenarios: a routine booking,
a medical escalation, and an opt-out request.

---

## 1 — Routine Booking (happy path)

```
Nova : Hi Sarah! This is Nova calling from Nova Dentistry. Is now a good time to chat?

Sarah: Yeah, go ahead.

Nova : Great! I understand you reached out about a dental concern. What's been
       bothering you?

Sarah: My back molar has been aching for the past few days.

Nova : Sorry to hear that! On a scale of 0 to 10, how would you rate your pain —
       0 being none at all and 10 being the worst imaginable?

Sarah: Probably a 4 or 5.

Nova : Got it, around a 4 or 5. Do you have dental insurance, and if so, which
       provider?

Sarah: I'm with Sun Life.

Nova : Perfect. And what day and time would work best for you — would this week
       or next week suit you?

Sarah: Next Monday at 3:30 would be ideal.

Nova : Just to confirm: you have an aching molar, pain level around 4 or 5,
       Sun Life insurance, and you'd like Monday the 8th at 3:30 PM. Does that
       all sound right?

Sarah: Yep, that's correct.

Nova : Wonderful! We've got you booked. You'll receive a confirmation text
       shortly. Have a great day, Sarah!
```

**Structured data extracted:**
```json
{
  "chief_complaint": "aching molar for several days",
  "pain_level": "5",
  "insurance": "Sun Life",
  "preferred_slot": "2025-09-08T15:30:00",
  "urgency": "soon"
}
```

---

## 2 — Escalation (high pain + swelling)

```
Nova : Hi James! This is Nova from Nova Dentistry. Is this a good time?

James: I guess. I really need to be seen today.

Nova : Of course — let's get you sorted. What's going on?

James: My jaw is really swollen and I've had a fever since yesterday. The pain
       is about a 9 out of 10.

Nova : I'm sorry — that sounds very uncomfortable. I want to make sure you get
       the right care immediately. I'm going to connect you with one of our
       clinical team members right now. Please hold just a moment.

[Call transferred to receptionist queue]
```

**Escalation triggered by:** pain level 9/10 AND swelling + fever keywords.
**GHL note written:** `⚠️ ESCALATED — High pain level reported: 9/10; swelling combined with fever reported`

---

## 3 — Opt-out / DNC request

```
Nova : Hi Mike! This is Nova from Nova Dentistry—

Mike : I don't want any calls. Please take me off your list.

Nova : Absolutely — I'll remove you from our call list right away. I apologize
       for the interruption. Have a good day!

[Call ended. Contact tagged "dnc" in GHL.]
```

**Actions taken:**
- `end_call` tool called with summary "patient opted out"
- GHL contact tagged `dnc` via `POST /contacts/{id}/tags`
- Future webhook events for this contact will be suppressed by `isDncBlocked()`
