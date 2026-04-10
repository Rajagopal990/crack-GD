import os

with open('server.py', 'r', encoding='utf-8') as f:
    lines = f.readlines()

new_lines = """
def get_safe_response_text(response) -> str:
    try:
        return response.text
    except ValueError:
        return ""
    except Exception:
        return ""

def get_gemini_model():
    if not GEMINI_API_KEY or genai is None:
        return None
    try:
        return genai.GenerativeModel(GEMINI_MODEL)
    except Exception:
        return None

def require_gemini_model():
    model = get_gemini_model()
    if model is None:
        raise RuntimeError('Gemini AI is not configured. Add GEMINI_API_KEY to your .env file and restart the backend.')
    return model

def extract_json_object(text: str):
    import re, json
    cleaned = (text or '').strip()
    if not cleaned:
        raise RuntimeError('Gemini returned an empty response.')
    match = re.search(r'\\{.*\\}', cleaned, re.DOTALL)
    if not match:
        raise RuntimeError(f'Gemini response did not contain valid JSON. Received: {cleaned[:100]}')
    try:
        return json.loads(match.group(0))
    except json.JSONDecodeError as exc:
        raise RuntimeError(f'Gemini returned invalid JSON: {exc}') from exc

def generate_ai_transcript_feedback(transcript: str, duration_minutes: float, body_findings = None):
    import json
    metrics = get_transcript_metrics(transcript, duration_minutes)
    try:
        model = require_gemini_model()
        prompt = f'''
You are an expert AI evaluator for online group discussion performance.
Analyze the candidate's transcript and return only valid JSON.
Candidate transcript:
{transcript.strip() or 'No transcript available.'}

Session duration in minutes: {duration_minutes}
Transcript metrics: {json.dumps(metrics)}
Body language findings: {json.dumps(body_findings or [])}

Return JSON only with exactly these keys:
{{
  "speechScore": 0-100 integer,
  "strengths": ["short point"],
  "improvements": ["short point"],
  "grammarMatches": [
    {{
      "message": "brief grammar or speaking issue",
      "suggestion": "better version or action"
    }}
  ],
  "contentAnalysis": "short paragraph",
  "placesToImprove": "one concise paragraph"
}}
'''
        response = model.generate_content(prompt)
        text = get_safe_response_text(response)
        parsed = extract_json_object(text)
        return {
            'speechScore': clamp(parsed.get('speechScore', 0)),
            'strengths': [str(item) for item in (parsed.get('strengths') or [])][:4] or ['Continue practicing'],
            'improvements': [str(item) for item in (parsed.get('improvements') or [])][:4] or ['Work on clarity'],
            'grammar_matches': [
                {
                    'message': str(item.get('message', 'Language issue')),
                    'suggestion': str(item.get('suggestion', 'Revise the sentence for clarity')),
                }
                for item in (parsed.get('grammarMatches') or [])[:6]
                if isinstance(item, dict)
            ],
            'contentAnalysis': str(parsed.get('contentAnalysis', 'AI analysis could not generate a detailed summary.')).strip(),
            'placesToImprove': str(parsed.get('placesToImprove', 'Practice more.')).strip(),
            'metrics': metrics,
            'model': GEMINI_MODEL,
        }
    except Exception as e:
        print(f'AI Feedback Error: {e}')
        return {
            'speechScore': 55,
            'strengths': ['Attempted practice.'],
            'improvements': [f'System Error: {e}'],
            'grammar_matches': [],
            'contentAnalysis': f'Error details: {e}',
            'placesToImprove': 'Verify your API connection.',
            'metrics': metrics,
            'model': 'fallback',
        }

def summarize_room_participants(room_id: str):
    participants = query_all(
        'SELECT participant_name, latest_transcript FROM room_participants WHERE room_id = %s ORDER BY joined_at ASC',
        (room_id.upper(),),
    )
    summary = []
    for participant in participants:
        transcript = (participant.get('latest_transcript') or '').strip()
        result = generate_ai_transcript_feedback(transcript, 2) if transcript else None
        summary.append({
            'name': participant['participant_name'],
            'hasTranscript': bool(transcript),
            'speechScore': result['speechScore'] if result else 0,
            'strengths': result['strengths'] if result else ['No transcript.'],
            'improvements': result['improvements'] if result else ['No transcript.'],
            'metrics': result['metrics'] if result else {
                'wordCount': 0, 'sentenceCount': 0, 'fillerCount': 0, 'wpm': 0, 'uniqueWordRatio': 0,
            },
        })
    return summary

def generate_topic_with_gemini() -> str:
    import random, re
    fallback_topics = [
        'Should AI replace human screening?',
        'Remote vs Office Work',
        'Should social media be regulated?'
    ]
    try:
        model = require_gemini_model()
        prompt = 'Generate one fresh, concise group discussion topic for college students. Return only one topic sentence.'
        response = model.generate_content(prompt)
        text = get_safe_response_text(response).strip()
        cleaned = re.sub(r'^\\s*[-*\\d.)]+\\s*', '', text).strip().strip('"')
        return cleaned or random.choice(fallback_topics)
    except Exception as e:
        print(f'AI Topic Error: {e}')
        return random.choice(fallback_topics)

def mentor_chat_reply(message: str) -> str:
    user_message = (message or '').strip()
    if not user_message:
        return 'Ask me anything about group discussions and interviews.'
    try:
        model = require_gemini_model()
        system_prompt = 'You are Crack GD Mentor, an AI assistant for group discussion and interview prep. Be concise.'
        response = model.generate_content([system_prompt, user_message])
        text = get_safe_response_text(response).strip()
        return text or 'Sorry, I returned empty.'
    except Exception as e:
        print(f'AI Mentor Error: {e}')
        return f'Encountered an error: {e}'
"""

with open('server_fixed.py', 'w', encoding='utf-8') as f:
    f.writelines(lines[:572])
    f.write(new_lines)
    f.write('\n\n')
    f.writelines(lines[1016:])

import shutil
shutil.copy('server.py', 'server.py.bak')
shutil.move('server_fixed.py', 'server.py')
print('Server fixes applied.')
