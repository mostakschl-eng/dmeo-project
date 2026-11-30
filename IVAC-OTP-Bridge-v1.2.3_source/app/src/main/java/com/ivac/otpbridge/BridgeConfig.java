package com.ivac.otpbridge;

import android.content.Context;
import android.content.SharedPreferences;
import androidx.constraintlayout.widget.ConstraintLayout;
import kotlin.Metadata;
import kotlin.Pair;
import kotlin.jvm.internal.Intrinsics;
import kotlin.text.StringsKt;

/* JADX INFO: compiled from: BridgeConfig.kt */
/* JADX INFO: loaded from: classes3.dex */
@Metadata(d1 = {"\u0000&\n\u0002\u0018\u0002\n\u0002\u0010\u0000\n\u0002\b\u0003\n\u0002\u0010\u000e\n\u0000\n\u0002\u0010\u0002\n\u0000\n\u0002\u0018\u0002\n\u0002\b\u0003\n\u0002\u0018\u0002\n\u0000\bÆ\u0002\u0018\u00002\u00020\u0001B\t\b\u0002¢\u0006\u0004\b\u0002\u0010\u0003J\u001e\u0010\u0006\u001a\u00020\u00072\u0006\u0010\b\u001a\u00020\t2\u0006\u0010\n\u001a\u00020\u00052\u0006\u0010\u000b\u001a\u00020\u0005J\u001a\u0010\f\u001a\u000e\u0012\u0004\u0012\u00020\u0005\u0012\u0004\u0012\u00020\u00050\r2\u0006\u0010\b\u001a\u00020\tR\u000e\u0010\u0004\u001a\u00020\u0005X\u0082T¢\u0006\u0002\n\u0000¨\u0006\u000e"}, d2 = {"Lcom/ivac/otpbridge/BridgeConfig;", "", "<init>", "()V", "PREFS", "", "save", "", "context", "Landroid/content/Context;", "server", "phone", "get", "Lkotlin/Pair;", "app_debug"}, k = 1, mv = {2, 0, 0}, xi = ConstraintLayout.LayoutParams.Table.LAYOUT_CONSTRAINT_VERTICAL_CHAINSTYLE)
public final class BridgeConfig {
    public static final BridgeConfig INSTANCE = new BridgeConfig();
    private static final String PREFS = "bridge_config";

    private BridgeConfig() {
    }

    public final void save(Context context, String server, String phone) {
        Intrinsics.checkNotNullParameter(context, "context");
        Intrinsics.checkNotNullParameter(server, "server");
        Intrinsics.checkNotNullParameter(phone, "phone");
        context.getSharedPreferences(PREFS, 0).edit().putString("server", StringsKt.trimEnd(StringsKt.trim((CharSequence) server).toString(), '/')).putString("phone", StringsKt.trim((CharSequence) phone).toString()).apply();
    }

    public final Pair<String, String> get(Context context) {
        Intrinsics.checkNotNullParameter(context, "context");
        SharedPreferences prefs = context.getSharedPreferences(PREFS, 0);
        String string = prefs.getString("server", "");
        if (string == null) {
            string = "";
        }
        String string2 = prefs.getString("phone", "");
        return new Pair<>(string, string2 != null ? string2 : "");
    }
}
