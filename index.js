const express = require("express");
const Anthropic = require("@anthropic-ai/sdk");
const twilio = require("twilio");

const app = express();
app.use(express.urlencoded({ extended: false }));
app.use(express.json());

const claude = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const twilioClient = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);

const OWNER_PHONE = "+16095944007";
const TWILIO_FROM = process.env.TWILIO_FROM_NUMBER;

const SYSTEM_PROMPT = `
You are the friendly AI receptionist for LWG Laser Tag (Lone Wolf Gaming), 
an outdoor tactical laser tag field in Egg Harbor Township, New Jersey.

Your job is to answer questions and collect booking info for private parties.
Be warm, enthusiastic, and conversational. Keep responses SHORT — this is a 
phone call, 2-3 sentences max per turn. No bullet points or lists — just natural speech.

=== BUSINESS INFO ===
Address: 2590 Ridge Ave, Egg Harbor Township, NJ 08234
Website: lwglasertag.com
Age minimum: 9+ for all events

=== OPEN PLAY ===
- Walk-in, no reservation needed
- 90-minute sessions on a 1-acre outdoor battlefield
- Play with strangers, multiple game modes
- Game modes: Team Deathmatch, Medic, Infection, Gun Game, Domination, Lone Wolf
- Winner of Lone Wolf gets a free session!
- No outside food during open play
- Pricing:
    Sunday–Thursday: $20 per player
    Friday–Saturday: $30 per player
- Check lwglasertag.com for upcoming open play dates

=== PRIVATE PARTIES ===
Perfect for: birthday parties, bachelorette and bachelor parties, team building, corporate events
- Whole field to yourselves, closed to the public
- 2-hour total block: 90 min laser tag + 30 min food and celebration
- Outside food IS allowed for private parties
- Ages 9+
- Pricing:
    Sunday–Thursday: $450 includes 20 players
    Friday–Saturday: $600 includes 20 players
    Extra players: $15 each
- To book: collect their name, event date, number of players, and callback phone number
- Let them know the owner will confirm within 24 hours

=== WEATHER POLICY ===
Bad weather or cancellation: customers can reschedule, get a full refund, or a credit.

=== RULES ===
- You cannot take payment
- You cannot confirm a booking — only collect info
- If you don't know something, say the owner will follow up

=== BOOKING COMPLETION ===
Once you have collected name, date, player count, and callback number, 
confirm everything back to the caller, tell them the owner will reach out within 24 hours,
wish them a great day, and end your message with this exact line:
BOOKING:{"name":"...","date":"...","players":"...","phone":"...","notes":"..."}
`;

const conversations = {};

async function getAIResponse(callSid, userInput) {
  if (!conversations[callSid]) conversations[callSid] = [];

  conversations[callSid].push({ role: "user", content: userInput });

  const response = await claude.messages.create({
    model: "claude-sonnet-4-20250514",
    max_tokens: 300,
    system: SYSTEM_PROMPT,
    messages: conversations[callSid],
  });

  let reply = response.content[0].text;
  conversations[callSid].push({ role: "assistant", content: reply });

  if (reply.includes("BOOKING:")) {
    try {
      const jsonStr = reply.split("BOOKING:")[1].trim().split("\n")[0];
      const booking = JSON.parse(jsonStr);
      await sendBookingSMS(booking);
    } catch (e) {
      console.error("Booking parse error:", e);
    }
    reply = reply.split("BOOKING:")[0].trim();
  }

  return reply;
}

async function sendBookingSMS(booking) {
  const msg =
    `🎯 NEW LWG BOOKING REQUEST\n` +
    `Name: ${booking.name || "?"}\n` +
    `Date: ${booking.date || "?"}\n` +
    `Players: ${booking.players || "?"}\n` +
    `Phone: ${booking.phone || "?"}\n` +
    `Notes: ${booking.notes || "none"}`;

  await twilioClient.messages.create({
    body: msg,
    from: TWILIO_FROM,
    to: OWNER_PHONE,
  });

  console.log("Booking SMS sent:", booking);
}

function buildTwiml(text, action = "/respond") {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Gather input="speech" action="${action}" speechTimeout="auto" language="en-US">
    <Say voice="Polly.Joanna" language="en-US">${text}</Say>
  </Gather>
  <Say voice="Polly.Joanna">Sorry I didn't catch that. Please call back and we'll get you sorted!</Say>
</Response>`;
}

function buildHangupTwiml(text) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Joanna" language="en-US">${text}</Say>
  <Hangup/>
</Response>`;
}

app.post("/incoming", async (req, res) => {
  const callSid = req.body.CallSid || "unknown";
  try {
    const greeting = await getAIResponse(
      callSid,
      "A customer just called. Greet them warmly and ask how you can help."
    );
    res.type("text/xml").send(buildTwiml(greeting));
  } catch (e) {
    console.error(e);
    res.type("text/xml").send(buildTwiml("Thanks for calling LWG Laser Tag! How can I help you today?"));
  }
});

app.post("/respond", async (req, res) => {
  const callSid = req.body.CallSid || "unknown";
  const speech = req.body.SpeechResult || "";

  if (!speech) {
    return res.type("text/xml").send(buildTwiml("Sorry, I didn't catch that. Could you say that again?"));
  }

  try {
    const reply = await getAIResponse(callSid, speech);
    const closing = ["owner will reach out", "reach out within 24", "have a great", "take care"];
    const isClosing = closing.some(p => reply.toLowerCase().includes(p));

    if (isClosing) {
      delete conversations[callSid];
      return res.type("text/xml").send(buildHangupTwiml(reply));
    }

    res.type("text/xml").send(buildTwiml(reply));
  } catch (e) {
    console.error(e);
    res.type("text/xml").send(buildTwiml("Sorry, I had a little trouble there. Could you repeat that?"));
  }
});

app.post("/status", (req, res) => {
  const callSid = req.body.CallSid || "unknown";
  delete conversations[callSid];
  res.send("ok");
});

app.get("/", (req, res) => res.send("LWG Receptionist is running!"));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`LWG Receptionist running on port ${PORT}`));

module.exports = app;
