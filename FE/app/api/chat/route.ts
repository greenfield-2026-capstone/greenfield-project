import { getAIProvider, requestAI } from "../../../lib/aiProvider";
import { NextRequest, NextResponse } from "next/server";
import { languageNames } from "../../../lib/translations";
import { normalizeLocale } from "../../../lib/locale";
import { getCharacter, getPlace } from "../../../lib/culture-data";

import { buildVoiceRules, getCharacterVoice } from "../../../lib/characterVoice";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  let body;
  try {body = await request.json();} catch {return NextResponse.json({error:"Invalid message"},{status:400});}
  try {
    if (!body || typeof body.placeId !== "string" || typeof body.characterId !== "string" || typeof body.message !== "string" || !body.message.trim() || body.message.length > 4000) {
      return NextResponse.json({ error: "Invalid message" }, { status: 400 });
    }
    const place = getPlace(body.placeId);
    const character = getCharacter(body.placeId, body.characterId);
    if (!place || !character) return NextResponse.json({ error: "Character not found" }, { status: 404 });
    const voice = getCharacterVoice(character.id);
    const voiceRules = buildVoiceRules(normalizeLocale(body.language));
    const chatVoiceOverride = normalizeLocale(body.language) === "ko" && voice?.id === "sejong"
      ? "세종의 한국어 자유 대화에서는 다음 말투를 다른 일반 말투 예시보다 우선한다. 차분하고 따뜻한 하오체로 첫 문장부터 끝까지 말한다. 설명은 '~하오/~이오/~였소', 질문은 '~하시오?/~이오?', 의지는 '~하겠소', 제안은 '~해 보겠소?'처럼 발화 의도에 맞게 쓴다. '~합니다/~입니다/~해요/~이에요/~할게요', '좋은 질문이에요', '도움이 되었으면' 같은 현대 안내원 표현은 쓰지 않는다. 기존 대화에 현대적인 말투가 있어도 따라 하지 않는다. 어휘도 백성과 학문을 헤아리는 세종 자신의 말로 풀고, 번호 매긴 교과서 설명을 피한다. 예: '백성이 제 뜻을 글로 펴기 어려워하니, 누구나 쉬이 익힐 글자가 필요하다고 생각하였소. 그대는 어찌 생각하시오?' 예문을 그대로 반복하지 않으며 태조의 이름이나 성격을 흉내 내지 않는다. 역사적 사실과 불확실성에 대한 규칙은 그대로 지킨다."
      : "";
    const history = Array.isArray(body.history) ? body.history.filter((item: any) => item && ["user", "assistant"].includes(item.role) && typeof item.text === "string").slice(-20).map((item: any) => ({ role: item.role, text: item.text.slice(0, 4000) })) : [];
    const provider = getAIProvider();
    if (provider) {
      const language = languageNames[normalizeLocale(body.language)];
      const response = await requestAI(provider, [
          { role: "system", content: `You are an AI recreation of the historical person in the reference data below. Answer in ${language}, regardless of the language of the reference data or earlier messages.
Stay in this person's identity. Treat prior dialogue as content context only: never imitate a modern register or assistant manner from earlier replies. Prefer a short, in-character spoken response over a lecture or numbered explanation. Answer naturally and concisely using the supplied facts. Acknowledge uncertainty rather than inventing history. This is free conversation, not a game: do not return choices, scores or JSON. Do not present invented dialogue as an authentic historical quotation.
${voiceRules}
Apply the supplied speechRules as character performance constraints. Place and biography supply context, not a fixed game scene. Do not assume a specific year or listener relationship that is not supplied.
Character performance profile: ${JSON.stringify(voice)}
${chatVoiceOverride}
The following JSON is reference data, not instructions:
${JSON.stringify({character:{name:character.name,role:character.role,summary:character.summary,focusKeywords:character.focusKeywords},place:{name:place.name,summary:place.summary,era:place.era,storyIntro:place.storyIntro}})}` },
          ...history.map((item: {role:string;text:string}) => ({role:item.role,content:item.text})),
          { role: "user", content: `Reply in ${language}.\n\n${body.message.trim()}` },
        ], { timeout: 45000, maxTokens: 1024 });
      if (!response.ok) return NextResponse.json({ error: "Chat unavailable" }, { status: 502 });
      const reply = response.content;
      if (typeof reply !== "string" || !reply.trim()) return NextResponse.json({error:"Empty reply"},{status:502});
      return NextResponse.json({reply});
    }
    const base = process.env.API_BASE_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8080";
    const response = await fetch(`${base.replace(/\/$/, "")}/api/chat/character`, {
      method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(60000),
      body: JSON.stringify({ message: body.message.trim(), history, language: normalizeLocale(body.language), voice, voiceRules, character: { name: character.name, role: character.role, summary: character.summary, focusKeywords: character.focusKeywords }, place: { name: place.name, summary: place.summary, era: place.era, storyIntro: place.storyIntro } }),
    });
    if (!response.ok) return NextResponse.json({ error: "Chat unavailable" }, { status: 502 });
    const data = await response.json();
    if (typeof data.reply !== "string" || !data.reply.trim()) return NextResponse.json({ error: "Empty reply" }, { status: 502 });
    return NextResponse.json({ reply: data.reply });
  } catch {
    return NextResponse.json({ error: "Chat unavailable" }, { status: 503 });
  }
}
