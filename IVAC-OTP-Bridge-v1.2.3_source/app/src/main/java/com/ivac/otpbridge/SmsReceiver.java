package com.ivac.otpbridge;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.provider.Telephony;
import android.telephony.SmsMessage;
import android.util.Log;
import androidx.constraintlayout.widget.ConstraintLayout;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import kotlin.Metadata;
import kotlin.Pair;
import kotlin.collections.ArraysKt;
import kotlin.jvm.functions.Function1;
import kotlin.jvm.internal.Intrinsics;
import kotlin.text.Regex;
import kotlin.text.RegexOption;
import kotlin.text.StringsKt;

/* JADX INFO: compiled from: SmsReceiver.kt */
/* JADX INFO: loaded from: classes3.dex */
@Metadata(d1 = {"\u0000\u001e\n\u0002\u0018\u0002\n\u0002\u0018\u0002\n\u0002\b\u0003\n\u0002\u0010\u0002\n\u0000\n\u0002\u0018\u0002\n\u0000\n\u0002\u0018\u0002\n\u0000\u0018\u00002\u00020\u0001B\u0007¢\u0006\u0004\b\u0002\u0010\u0003J\u0018\u0010\u0004\u001a\u00020\u00052\u0006\u0010\u0006\u001a\u00020\u00072\u0006\u0010\b\u001a\u00020\tH\u0016¨\u0006\n"}, d2 = {"Lcom/ivac/otpbridge/SmsReceiver;", "Landroid/content/BroadcastReceiver;", "<init>", "()V", "onReceive", "", "context", "Landroid/content/Context;", "intent", "Landroid/content/Intent;", "app_debug"}, k = 1, mv = {2, 0, 0}, xi = ConstraintLayout.LayoutParams.Table.LAYOUT_CONSTRAINT_VERTICAL_CHAINSTYLE)
public final class SmsReceiver extends BroadcastReceiver {
    @Override // android.content.BroadcastReceiver
    public void onReceive(final Context context, Intent intent) {
        final String otp;
        Intrinsics.checkNotNullParameter(context, "context");
        Intrinsics.checkNotNullParameter(intent, "intent");
        if (Intrinsics.areEqual(intent.getAction(), "android.provider.Telephony.SMS_RECEIVED")) {
            SmsMessage[] parts = Telephony.Sms.Intents.getMessagesFromIntent(intent);
            Intrinsics.checkNotNull(parts);
            final String message = ArraysKt.joinToString$default(parts, "", (CharSequence) null, (CharSequence) null, 0, (CharSequence) null, new Function1() { // from class: com.ivac.otpbridge.SmsReceiver$$ExternalSyntheticLambda0
                @Override // kotlin.jvm.functions.Function1
                public final Object invoke(Object obj) {
                    return SmsReceiver.onReceive$lambda$0((SmsMessage) obj);
                }
            }, 30, (Object) null);
            SmsMessage smsMessage = (SmsMessage) ArraysKt.firstOrNull(parts);
            final String sender = smsMessage != null ? smsMessage.getOriginatingAddress() : null;
            boolean looksRelevant = new Regex("(ivac|otp|one[ -]?time|verification|verify|code|পাসকোড|কোড)", RegexOption.IGNORE_CASE).containsMatchIn(message);
            if (looksRelevant && (otp = OtpParser.INSTANCE.extract(message)) != null) {
                final BroadcastReceiver.PendingResult pending = goAsync();
                Executors.newSingleThreadExecutor().execute(new Runnable() { // from class: com.ivac.otpbridge.SmsReceiver$$ExternalSyntheticLambda1
                    @Override // java.lang.Runnable
                    public final void run() throws Throwable {
                        SmsReceiver.onReceive$lambda$1(context, otp, sender, message, pending);
                    }
                });
            }
        }
    }

    /* JADX INFO: Access modifiers changed from: private */
    public static final CharSequence onReceive$lambda$0(SmsMessage it) {
        String messageBody = it.getMessageBody();
        if (messageBody == null) {
            messageBody = "";
        }
        return messageBody;
    }

    /* JADX INFO: Access modifiers changed from: private */
    public static final void onReceive$lambda$1(Context $context, String $otp, String $sender, String $message, BroadcastReceiver.PendingResult $pending) throws Throwable {
        try {
            try {
                try {
                    Pair<String, String> pair = BridgeConfig.INSTANCE.get($context);
                    String server = pair.component1();
                    String phone = pair.component2();
                    if (!StringsKt.isBlank(server) && !StringsKt.isBlank(phone)) {
                        Pair<Boolean, String> pairSendOtp = ApiClient.INSTANCE.sendOtp(server, phone, BuildConfig.DEVICE_TOKEN, $otp, $sender, $message);
                        for (int retries = 0; !pairSendOtp.getFirst().booleanValue() && StringsKt.contains((CharSequence) pairSendOtp.getSecond(), (CharSequence) "No application is waiting", true) && retries < 5; retries++) {
                            TimeUnit.SECONDS.sleep(3L);
                            pairSendOtp = ApiClient.INSTANCE.sendOtp(server, phone, BuildConfig.DEVICE_TOKEN, $otp, $sender, $message);
                        }
                        Log.i("IvacOtpBridge", pairSendOtp.getFirst().booleanValue() ? "OTP delivered" : "OTP rejected: " + ((Object) pairSendOtp.getSecond()));
                    }
                } catch (Exception e) {
                    error = e;
                    Log.e("IvacOtpBridge", "OTP delivery failed", error);
                }
            } catch (Throwable th) {
                th = th;
                $pending.finish();
                throw th;
            }
        } catch (Exception e2) {
            error = e2;
        } catch (Throwable th2) {
            th = th2;
            $pending.finish();
            throw th;
        }
        $pending.finish();
    }
}
