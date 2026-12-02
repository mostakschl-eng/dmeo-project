package com.ivac.otpbridge.data

import com.ivac.otpbridge.BuildConfig
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

data class ApiResult(
    val ok: Boolean,
    val statusCode: Int,
    val message: String,
)

object BridgeClient {
    private const val TIMEOUT_MS = 10_000

    fun health(
        phone: String,
        pairKey: String,
        deviceId: String,
    ): ApiResult {
        val payload = JSONObject()
            .put("p_phone", phone)
            .put("p_pair_key", pairKey.trim().uppercase())
            .put("p_device_id", deviceId)
            .toString()

        return postRpc("device_health", payload)
    }

    fun connect(
        phone: String,
        pairKey: String,
        deviceId: String,
    ): ApiResult {
        val payload = JSONObject()
            .put("p_phone", phone)
            .put("p_pair_key", pairKey.trim().uppercase())
            .put("p_device_id", deviceId)
            .put("p_app_version", BuildConfig.VERSION_NAME)
            .toString()

        return postRpc("device_connect", payload)
    }

    fun disconnect(
        phone: String,
        pairKey: String,
        deviceId: String,
    ): ApiResult {
        val payload = JSONObject()
            .put("p_phone", phone)
            .put("p_pair_key", pairKey.trim().uppercase())
            .put("p_device_id", deviceId)
            .toString()

        return postRpc("device_disconnect", payload)
    }

    fun sendOtp(
        phone: String,
        pairKey: String,
        deviceId: String,
        otp: String,
        sender: String?,
        message: String,
    ): ApiResult {
        val payload = JSONObject()
            .put("p_phone", phone)
            .put("p_pair_key", pairKey.trim().uppercase())
            .put("p_device_id", deviceId)
            .put("p_otp", otp)
            .put("p_sender", sender ?: JSONObject.NULL)
            .put("p_message", message)
            .toString()

        return postRpc("device_submit_otp", payload)
    }

    private fun postRpc(rpcName: String, body: String): ApiResult {
        val baseUrl = BuildConfig.SUPABASE_URL.trimEnd('/')
        val anonKey = BuildConfig.SUPABASE_ANON_KEY
        val url = "$baseUrl/rest/v1/rpc/$rpcName"

        val connection = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = TIMEOUT_MS
            readTimeout = TIMEOUT_MS
            setRequestProperty("apikey", anonKey)
            setRequestProperty("Authorization", "Bearer $anonKey")
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("Accept", "application/json")
        }

        return try {
            connection.doOutput = true
            connection.outputStream.use { out ->
                out.write(body.toByteArray(Charsets.UTF_8))
            }

            val code = connection.responseCode
            val httpOk = code in 200..299
            val stream = if (httpOk) connection.inputStream else connection.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }
                ?.takeIf { it.isNotBlank() }
                ?: "HTTP $code"

            if (!httpOk) {
                return ApiResult(ok = false, statusCode = code, message = text)
            }

            val json = runCatching { JSONObject(text) }.getOrNull()
            if (json != null) {
                val rpcOk = json.optBoolean("ok", false)
                val msg = json.optString("message").ifBlank {
                    json.optString("status").ifBlank { text }
                }
                ApiResult(ok = rpcOk, statusCode = code, message = msg)
            } else {
                ApiResult(ok = true, statusCode = code, message = text)
            }
        } finally {
            connection.disconnect()
        }
    }
}
