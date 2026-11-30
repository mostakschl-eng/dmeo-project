package com.ivac.otpbridge;

import androidx.constraintlayout.widget.ConstraintLayout;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.Reader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLConnection;
import kotlin.Metadata;
import kotlin.Pair;
import kotlin.Unit;
import kotlin.io.CloseableKt;
import kotlin.io.TextStreamsKt;
import kotlin.jvm.internal.Intrinsics;
import kotlin.text.Charsets;
import org.json.JSONObject;

/* JADX INFO: compiled from: ApiClient.kt */
/* JADX INFO: loaded from: classes3.dex */
@Metadata(d1 = {"\u0000\u001c\n\u0002\u0018\u0002\n\u0002\u0010\u0000\n\u0002\b\u0003\n\u0002\u0018\u0002\n\u0002\u0010\u000b\n\u0002\u0010\u000e\n\u0002\b\u000e\bÆ\u0002\u0018\u00002\u00020\u0001B\t\b\u0002¢\u0006\u0004\b\u0002\u0010\u0003J\"\u0010\u0004\u001a\u000e\u0012\u0004\u0012\u00020\u0006\u0012\u0004\u0012\u00020\u00070\u00052\u0006\u0010\b\u001a\u00020\u00072\u0006\u0010\t\u001a\u00020\u0007J2\u0010\n\u001a\u000e\u0012\u0004\u0012\u00020\u0006\u0012\u0004\u0012\u00020\u00070\u00052\u0006\u0010\b\u001a\u00020\u00072\u0006\u0010\u000b\u001a\u00020\u00072\u0006\u0010\t\u001a\u00020\u00072\u0006\u0010\f\u001a\u00020\u0007JD\u0010\r\u001a\u000e\u0012\u0004\u0012\u00020\u0006\u0012\u0004\u0012\u00020\u00070\u00052\u0006\u0010\b\u001a\u00020\u00072\u0006\u0010\u000b\u001a\u00020\u00072\u0006\u0010\t\u001a\u00020\u00072\u0006\u0010\u000e\u001a\u00020\u00072\b\u0010\u000f\u001a\u0004\u0018\u00010\u00072\u0006\u0010\u0010\u001a\u00020\u0007J6\u0010\u0011\u001a\u000e\u0012\u0004\u0012\u00020\u0006\u0012\u0004\u0012\u00020\u00070\u00052\u0006\u0010\u0012\u001a\u00020\u00072\u0006\u0010\u0013\u001a\u00020\u00072\u0006\u0010\t\u001a\u00020\u00072\b\u0010\u0014\u001a\u0004\u0018\u00010\u0007H\u0002¨\u0006\u0015"}, d2 = {"Lcom/ivac/otpbridge/ApiClient;", "", "<init>", "()V", "health", "Lkotlin/Pair;", "", "", "server", "token", "connect", "phone", "deviceId", "sendOtp", "otp", "sender", "message", "request", "url", "method", "body", "app_debug"}, k = 1, mv = {2, 0, 0}, xi = ConstraintLayout.LayoutParams.Table.LAYOUT_CONSTRAINT_VERTICAL_CHAINSTYLE)
public final class ApiClient {
    public static final ApiClient INSTANCE = new ApiClient();

    private ApiClient() {
    }

    public final Pair<Boolean, String> health(String server, String token) {
        Intrinsics.checkNotNullParameter(server, "server");
        Intrinsics.checkNotNullParameter(token, "token");
        return request(server + "/device/health", "GET", token, null);
    }

    public final Pair<Boolean, String> connect(String server, String phone, String token, String deviceId) {
        Intrinsics.checkNotNullParameter(server, "server");
        Intrinsics.checkNotNullParameter(phone, "phone");
        Intrinsics.checkNotNullParameter(token, "token");
        Intrinsics.checkNotNullParameter(deviceId, "deviceId");
        String body = new JSONObject().put("phone", phone).put("deviceId", deviceId).put("appVersion", BuildConfig.VERSION_NAME).toString();
        Intrinsics.checkNotNullExpressionValue(body, "toString(...)");
        return request(server + "/device/connect", "POST", token, body);
    }

    public final Pair<Boolean, String> sendOtp(String server, String phone, String token, String otp, String sender, String message) {
        Intrinsics.checkNotNullParameter(server, "server");
        Intrinsics.checkNotNullParameter(phone, "phone");
        Intrinsics.checkNotNullParameter(token, "token");
        Intrinsics.checkNotNullParameter(otp, "otp");
        Intrinsics.checkNotNullParameter(message, "message");
        String body = new JSONObject().put("phone", phone).put("otp", otp).put("sender", sender).put("message", message).toString();
        Intrinsics.checkNotNullExpressionValue(body, "toString(...)");
        return request(server + "/device/otp", "POST", token, body);
    }

    /* JADX WARN: Code duplicated, block: B:42:0x00ad A[Catch: all -> 0x00ca, TryCatch #2 {all -> 0x00ca, blocks: (B:3:0x0011, B:5:0x002c, B:7:0x0049, B:12:0x0050, B:13:0x0053, B:14:0x0054, B:20:0x0066, B:26:0x0075, B:28:0x007b, B:30:0x0088, B:32:0x0093, B:34:0x00a0, B:43:0x00c0, B:40:0x00a9, B:41:0x00ac, B:31:0x008b, B:42:0x00ad, B:21:0x006b, B:33:0x0095, B:38:0x00a7, B:6:0x0035, B:10:0x004e), top: B:53:0x0011, inners: #0, #1, #3, #4 }] */
    private final Pair<Boolean, String> request(String url, String method, String token, String body) throws IOException {
        String text;
        URLConnection uRLConnectionOpenConnection = new URL(url).openConnection();
        Intrinsics.checkNotNull(uRLConnectionOpenConnection, "null cannot be cast to non-null type java.net.HttpURLConnection");
        HttpURLConnection connection = (HttpURLConnection) uRLConnectionOpenConnection;
        try {
            connection.setRequestMethod(method);
            connection.setConnectTimeout(8000);
            connection.setReadTimeout(8000);
            connection.setRequestProperty("X-Device-Token", token);
            connection.setRequestProperty("Content-Type", "application/json");
            boolean z = true;
            if (body != null) {
                connection.setDoOutput(true);
                OutputStream outputStream = connection.getOutputStream();
                try {
                    OutputStream it = outputStream;
                    byte[] bytes = body.getBytes(Charsets.UTF_8);
                    Intrinsics.checkNotNullExpressionValue(bytes, "getBytes(...)");
                    it.write(bytes);
                    Unit unit = Unit.INSTANCE;
                    CloseableKt.closeFinally(outputStream, null);
                } catch (Throwable th) {
                    try {
                        throw th;
                    } catch (Throwable th2) {
                        CloseableKt.closeFinally(outputStream, th);
                        throw th2;
                    }
                }
            }
            int code = connection.getResponseCode();
            InputStream stream = 200 <= code && code < 300 ? connection.getInputStream() : connection.getErrorStream();
            if (200 > code || code >= 300) {
                z = false;
            }
            Boolean boolValueOf = Boolean.valueOf(z);
            if (stream != null) {
                Reader inputStreamReader = new InputStreamReader(stream, Charsets.UTF_8);
                BufferedReader bufferedReader = inputStreamReader instanceof BufferedReader ? (BufferedReader) inputStreamReader : new BufferedReader(inputStreamReader, 8192);
                try {
                    BufferedReader it2 = bufferedReader;
                    text = TextStreamsKt.readText(it2);
                    CloseableKt.closeFinally(bufferedReader, null);
                    if (text == null) {
                        text = "HTTP " + code;
                    }
                } catch (Throwable th3) {
                    try {
                        throw th3;
                    } catch (Throwable th4) {
                        CloseableKt.closeFinally(bufferedReader, th3);
                        throw th4;
                    }
                }
            } else {
                text = "HTTP " + code;
            }
            Pair<Boolean, String> pair = new Pair<>(boolValueOf, text);
            connection.disconnect();
            return pair;
        } catch (Throwable th5) {
            connection.disconnect();
            throw th5;
        }
    }
}
