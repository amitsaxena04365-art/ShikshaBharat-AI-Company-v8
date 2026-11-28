import { getCapabilities } from "./capability-registry.js";

const MAX_MISSION_LENGTH = 3000;

export async function runGeminiToolCall({
  mission,
  apiKey = process.env.GEMINI_API_KEY,
  model = process.env.GEMINI_MODEL || "gemini-flash-lite-latest"
}) {
  const cleanMission = String(mission || "").trim();

  if (!cleanMission || cleanMission.length > MAX_MISSION_LENGTH) {
    throw new Error("Mission must be between 1 and 3000 characters.");
  }

  if (!apiKey) {
    throw new Error("Gemini API key is not configured.");
  }

  const tools = [{
    functionDeclarations: [{
      name: "list_capabilities",
      description: "Read the existing ShikshaBharat capability registry. This tool makes no changes.",
      parameters: {
        type: "OBJECT",
        properties: {}
      }
    }]
  }];

  const response = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(model) + ":generateContent",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{
            text: "You are the read-only assistant for ShikshaBharat AI Company. " +
              "Use list_capabilities when the user asks what capabilities are registered. " +
              "Never claim that a capability is installed merely because it is planned. " +
              "Do not request or expose secrets. The only available function is read-only."
          }]
        },
        contents: [{
          role: "user",
          parts: [{ text: cleanMission }]
        }],
        tools,
        toolConfig: {
          functionCallingConfig: { mode: "AUTO" }
        },
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 1200
        }
      }),
      signal: AbortSignal.timeout(30000)
    }
  );

  if (!response.ok) {
    throw new Error(`Gemini request failed (HTTP ${response.status}).`);
  }

  const data = await response.json();
  const parts = data.candidates?.[0]?.content?.parts || [];
  const call = parts.find(part => part.functionCall)?.functionCall;

  if (call) {
    if (call.name !== "list_capabilities") {
      return {
        ok: false,
        mode: "blocked",
        message: "Unknown tool call blocked. Nothing was executed."
      };
    }

    const capabilities = getCapabilities();

    return {
      ok: true,
      mode: "tool_call",
      tool: "list_capabilities",
      result: capabilities,
      message: "Read-only tool executed successfully."
    };
  }

  const text = parts
    .map(part => part.text || "")
    .filter(Boolean)
    .join("\n")
    .trim();

  if (!text) {
    throw new Error("Gemini returned neither text nor a supported tool call.");
  }

  return {
    ok: true,
    mode: "text",
    response: text
  };
}
