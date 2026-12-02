import { getAIProvider, requestAI } from "../../../lib/aiProvider";
import { buildVoiceRules } from "../../../lib/characterVoice";
import { NextRequest, NextResponse } from "next/server";
import { stories } from "../../../data/stories";
import { characters } from "../../../data/characters";
import { normalizeLocale } from "../../../lib/locale";
import { languageNames } from "../../../lib/translations";
import { buildDialoguePrompt } from "../../../lib/dialoguePrompt";
import { translateContent } from "../../../lib/contentTranslation";

export const runtime = "nodejs";
export const maxDuration = 60;

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

export async function POST(req: NextRequest) {
  let body;
  try { body = await req.json(); }
  catch { return fail("올바른 JSON 요청이 필요합니다.", 400); }
  if (!body || typeof body !== "object") return fail("요청이 올바르지 않습니다.", 400);
  const { storyId, turn, mode, history = [], selectedOption = null, affinity = 0 } = body;
  if (typeof storyId !== "string" || !Number.isInteger(turn) || turn < 1 ||
      !["choices", "reaction"].includes(mode) || !Array.isArray(history) ||
      history.length > 100 || !Number.isFinite(affinity)) {
    return fail("스토리, 장면 또는 요청 형식이 올바르지 않습니다.", 400);
  }
  if (mode === "reaction" && (!selectedOption || typeof selectedOption.text !== "string" || !selectedOption.text.trim())) {
    return fail("선택한 답변이 필요합니다.", 400);
  }
  if (!Object.hasOwn(stories, storyId)) return fail("스토리를 찾을 수 없습니다.", 404);
  const story = stories[storyId as keyof typeof stories];
  const scene = story.turns[turn as keyof typeof story.turns];
  if (!scene) return fail("장면을 찾을 수 없습니다.", 404);

  let provider;
  try {
    provider = getAIProvider();
    if (!provider) return fail("게임 AI 연결이 아직 설정되지 않았습니다. 관리자에게 문의해 주세요.", 503);
    if (!["http:", "https:"].includes(provider.endpoint.protocol) || provider.endpoint.origin === new URL(req.url).origin) throw new Error("Invalid endpoint");
  } catch { return fail("게임 AI 서버 주소 설정을 확인해 주세요.", 503); }

  const characterData = scene.characters.map(id => characters[id as keyof typeof characters]).filter(Boolean);
  const locale = normalizeLocale(body.language);
  const targetLanguage = languageNames[locale];
  const prompt = buildDialoguePrompt({ story, scene, characterData, turn, mode, history, selectedOption, affinity });
  try {
    const response = await requestAI(provider, [
        { role: "system", content: prompt + "\n" + buildVoiceRules(locale) + `\nCRITICAL LANGUAGE REQUIREMENT: Write every player-facing dialogue line and every option.text entirely in ${targetLanguage}. The source story is Korean, but Korean text must not appear in the output unless ${targetLanguage} is Korean. Keep all JSON keys, speaker IDs, emotion IDs and option types unchanged.` },
        { role: "user", content: "위 게임 규칙과 현재 장면을 따라 요청된 결과를 생성하라. 반드시 JSON 형식으로만 응답하라." },
      ], { timeout: 45000, maxTokens: 1536, temperature: 0.8 });
    if (!response.ok) {
      console.error("Dialogue provider status:", response.status);
      return fail("AI 응답을 받지 못했습니다. 잠시 후 다시 시도해 주세요.", 502);
    }
    const content = response.content;
    if (typeof content !== "string") throw new Error("Invalid content");
    const start = content.indexOf("{");
    const end = content.lastIndexOf("}");
    if (start < 0 || end < start) throw new Error("Missing JSON");
    const result = JSON.parse(content.slice(start, end + 1));
    if (mode === "choices") {
      let options = result.options;
      const types = ["supportive", "playful", "curious", "challenging"];
      if (!Array.isArray(options) || options.length !== 4 || options.some(o =>
        !o || !Number.isInteger(o.id) || !types.includes(o.type) || typeof o.text !== "string" || !o.text.trim() || !Number.isFinite(o.affinity_score)
      ) || new Set(options.map(o => o.id)).size !== 4 || new Set(options.map(o => o.type)).size !== 4) throw new Error("Invalid options");

      // Models occasionally ignore the requested locale for generated choices.
      // Translate only Korean option text so already localized options stay intact.
      if (locale !== "ko") {
        const koreanIndexes = options.flatMap((option, index) => /[\uac00-\ud7af]/.test(option.text) ? [index] : []);
        if (koreanIndexes.length) {
          const translated = await translateContent(
            koreanIndexes.map(index => ({ text: options[index].text })),
            locale,
          );
          koreanIndexes.forEach((index, translatedIndex) => {
            options[index] = { ...options[index], text: translated[translatedIndex].text };
          });
        }
      }

      for(let i=options.length-1;i>0;i--){
        const j=Math.floor(Math.random()*(i+1));
        [options[i],options[j]]=[options[j],options[i]];
      }
      options.forEach((option,index)=>{option.id=index+1;});
      return NextResponse.json({ options, meta: { storyId, turn, mode, background: scene.background } });
    }
    const line = result.dialogue?.[0];
    const speaker = characterData.find(c => c.id === line?.speaker);

    console.log("AI reaction:", result.dialogue);
    console.log("Speaker:", speaker?.id);
    console.log("Allowed emotions:", speaker?.emotions);

    if (!Array.isArray(result.dialogue) || result.dialogue.length < 1 || !speaker ||
        typeof line.text !== "string" || !line.text.trim() ||
        (line.emotion !== null && typeof line.emotion !== "string" && line.emotion !== undefined)) throw new Error("Invalid dialogue");
    if(line.emotion !== null && !(speaker.emotions as readonly string[]).includes(line.emotion)){
      console.warn("Dialogue emotion fallback:", {storyId,turn,speaker:speaker.id,emotion:line.emotion});
      line.emotion=(speaker.emotions as readonly string[]).includes("neutral")?"neutral":speaker.emotions[0];
    }
    return NextResponse.json({ dialogue: [line], meta: { storyId, turn, mode, background: scene.background } });
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    console.error("Dialogue request failed:", timedOut ? "timeout" : "provider or response error");
    return fail(timedOut ? "응답이 지연되고 있습니다. 다시 시도해 주세요." : "AI 응답을 처리하지 못했습니다. 다시 시도해 주세요.", timedOut ? 504 : 502);
  }
}
