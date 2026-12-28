/* Flashki — Gemini call (the only AI endpoint; the key stays local).
   v2: thinkingConfig(budget=0) حتى لا يستهلك النموذج الرصيد في "التفكير"،
   maxOutputTokens صريح، استخراج نص الرد + تسجيل usageMetadata في اللوج.
   v3 (المهمة 10): list_models — GET /v1beta/models يجلب قائمة النماذج
   المتاحة (الاسم، الاسم المعروض، الحدود، طرق التوليد المدعومة) ويستخدم
   أيضاً لفحص صحة الاعتماد بلا توليد (400 API_KEY_INVALID للمفتاح الفاسد).
   المفتاح يمرر كاستعلام ولا يُسجَّل في اللوج أبداً.
   v4 (المهمة 11): رسالة خطأ موحدة تحمل رمز الحالة + مهلة الخادم المعلنة
   [retry-delay] من تفاصيل الخطأ — لا تغيير في تخزين المفتاح أو اللوج. */

use serde_json::json;

const GEMINI_BASE: &str = "https://generativelanguage.googleapis.com/v1beta/models";
const LIST_PAGES_MAX: usize = 5;

/* المهمة 11: مهلة الخادم المعلنة تُنقل للواجهة كما هي — تستخرج retryDelay من
   تفاصيل الخطأ (google.rpc.RetryInfo مثل "26s") وتلحقها بأسلوب [retry-delay:26]
   كي يحترمها سلّم المحاولات في الواجهة بدل التصعيد الخاص به. */
fn retry_delay_secs(data: &serde_json::Value) -> Option<u64> {
    if let Some(details) = data["error"]["details"].as_array() {
        for item in details {
            if let Some(rd) = item["retryDelay"].as_str() {
                let trimmed = rd.trim().trim_end_matches('s');
                if let Ok(v) = trimmed.parse::<f64>() {
                    if v.is_finite() && v > 0.0 {
                        return Some(v.ceil() as u64);
                    }
                }
            }
        }
    }
    None
}

/* رسالة خطأ موحدة عبر المسارين: "Gemini API <status> : <msg> [retry-delay:N]" —
   رمز الحالة صريح كي يصنفه الواجهة (401/403/404/429/503) من أول مطابقة. */
fn api_error(status: reqwest::StatusCode, data: &serde_json::Value, text: &str) -> String {
    let msg = data["error"]["message"].as_str().unwrap_or_else(|| text.trim());
    let mut s = format!("Gemini API {} : {}", status, msg);
    if let Some(sec) = retry_delay_secs(data) {
        s.push_str(&format!(" [retry-delay:{}]", sec));
    }
    s
}

/* قائمة النماذج: ترحّم صفحات nextPageToken (حتى 5). يعيد JSON خام للواجهة
   التي توحّد الحقول. الخطأ يرجع نصاً يحمل رسالة Google (مفتاح/حصة) كي يصنفها
   المتصفح (صحة اعتماد ≠ توفر نموذج). */
pub async fn list_models(api_key: &str) -> Result<serde_json::Value, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;

    let mut all: Vec<serde_json::Value> = Vec::new();
    let mut page_token: Option<String> = None;
    let mut last_status = reqwest::StatusCode::OK;
    let mut last_err_msg = String::new();

    for _page in 0..LIST_PAGES_MAX {
        let mut req = client
            .get(GEMINI_BASE)
            .header("x-goog-api-key", api_key.trim())
            .query(&[("pageSize", "1000")]);
        if let Some(t) = &page_token {
            req = req.query(&[("pageToken", t)]);
        }
        let resp = req
            .send()
            .await
            .map_err(|e| format!("network error: {}", e))?;
        let status = resp.status();
        let text = resp.text().await.map_err(|e| e.to_string())?;
        let data: serde_json::Value = serde_json::from_str(&text)
            .unwrap_or_else(|_| json!({ "raw": text }));

        if !status.is_success() {
            last_status = status;
            last_err_msg = api_error(status, &data, &text)
                .splitn(2, " : ")
                .nth(1)
                .unwrap_or(text.trim())
                .to_string();
            break;
        }

        if let Some(arr) = data["models"].as_array() {
            all.extend(arr.iter().cloned());
        }
        page_token = data["nextPageToken"].as_str().map(String::from);
        if page_token.is_none() {
            break;
        }
    }

    if !last_status.is_success() {
        return Err(format!("Gemini API {} : {}", last_status, last_err_msg));
    }

    eprintln!("[flashki] gemini list_models: {} models", all.len());
    Ok(json!({ "models": all }))
}

/* json_mode: responseMimeType=application/json (+ responseSchema اختياري).
   max_tokens: القصة تحتاج أكثر من 4096 رمز (قصة + ترجمة + جمل + مفردات) وإلا قُطع الرد.
   يعيد (نص_الرد, usageMetadata) — lib.rs يغلّفهما كائن JSON للواجهة. */
pub async fn generate(
    api_key: &str,
    model: &str,
    prompt: &str,
    json_mode: bool,
    schema: Option<serde_json::Value>,
    use_thinking: bool,
    max_tokens: Option<u32>,
) -> Result<(String, serde_json::Value), String> {
    let url = format!("{}/{}:generateContent", GEMINI_BASE, model);
    let max_out = max_tokens.unwrap_or(4096).clamp(256, 32768);
    let mut gc = json!({
        "temperature": 0.4,
        "maxOutputTokens": max_out
    });
    /* thinkingBudget=0 يوقف "التفكير" على 2.5+ — بدونه يلتهم النموذج الرموز في
       thoughtsTokenCount ويعيد نصاً فارغاً (finishReason=MAX_TOKENS) */
    /* إرسال thinkingBudget=0 فقط لسلسلة gemini-2.5-* التي تطلبه — النماذج الأخرى ترفضه بـ 400 */
    if use_thinking && (model.starts_with("gemini-2.5-") || model.starts_with("gemma-4-")) {
        gc["thinkingConfig"] = json!({ "thinkingBudget": 0 });
    }
    if json_mode {
        gc["responseMimeType"] = json!("application/json");
        if let Some(s) = schema {
            gc["responseSchema"] = s;
        }
    }
    let body = json!({
        "contents": [{ "parts": [{ "text": prompt }] }],
        "generationConfig": gc
    });

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(90))
        .build()
        .map_err(|e| e.to_string())?;

    let mut body = body;
    let mut data: serde_json::Value;
    let mut status;
    let mut text;
    let mut retried_thinking = false;
    let mut retried_schema = false;

    loop {
        let resp = client
            .post(&url)
            .header("x-goog-api-key", api_key.trim())
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("network error: {}", e))?;

        status = resp.status();
        let retry = resp.headers().get("retry-after").and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<u64>().ok());
        text = resp.text().await.map_err(|e| e.to_string())?;
        data = serde_json::from_str(&text).unwrap_or_else(|_| json!({ "raw": text }));

        if status.is_success() {
            break;
        }
        let lower = text.to_lowercase();
        if status.as_u16() == 400 && !retried_thinking && (lower.contains("thinking") && lower.contains("budget") || lower.contains("thinkingconfig") || lower.contains("thinking_config")) {
            if let Some(gc_obj) = body["generationConfig"].as_object_mut() {
                if gc_obj.remove("thinkingConfig").is_some() {
                    retried_thinking = true;
                    eprintln!("[flashki] gemini {}: retrying without thinkingConfig", model);
                    continue;
                }
            }
        }
        if status.as_u16() == 400 && !retried_schema && (lower.contains("responseschema") || lower.contains("response_schema")) {
            if let Some(gc_obj) = body["generationConfig"].as_object_mut() {
                if gc_obj.remove("responseSchema").is_some() {
                    retried_schema = true;
                    eprintln!("[flashki] gemini {}: retrying without responseSchema", model);
                    continue;
                }
            }
        }
        let error = api_error(status, &data, &text);
        return Err(match retry {
            Some(seconds) => format!("{error} [retry-delay:{seconds}]"),
            None => error,
        });
    }

    let usage = data.get("usageMetadata").cloned().unwrap_or_else(|| json!({}));
    eprintln!("[flashki] gemini {} usage: {}", model, usage);

    let out = data["candidates"][0]["content"]["parts"]
        .as_array()
        .map(|parts| {
            parts
                .iter()
                .filter(|p| p["thought"].as_bool() != Some(true))
                .filter_map(|p| p["text"].as_str())
                .collect::<Vec<&str>>()
                .join("")
        })
        .unwrap_or_default();

    if out.trim().is_empty() {
        let finish = data["candidates"][0]["finishReason"].as_str().unwrap_or("?");
        return Err(format!(
            "empty response (finishReason={}, usage={})",
            finish, usage
        ));
    }
    Ok((out, usage))
}
