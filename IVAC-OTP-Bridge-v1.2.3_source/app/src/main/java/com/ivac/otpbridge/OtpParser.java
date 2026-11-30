package com.ivac.otpbridge;

import androidx.constraintlayout.widget.ConstraintLayout;
import java.util.Locale;
import java.util.Map;
import kotlin.Metadata;
import kotlin.TuplesKt;
import kotlin.collections.CollectionsKt;
import kotlin.collections.MapsKt;
import kotlin.jvm.functions.Function1;
import kotlin.jvm.internal.Intrinsics;
import kotlin.sequences.SequencesKt;
import kotlin.text.MatchResult;
import kotlin.text.Regex;
import kotlin.text.RegexOption;

/* JADX INFO: compiled from: OtpParser.kt */
/* JADX INFO: loaded from: classes3.dex */
@Metadata(d1 = {"\u0000\u0018\n\u0002\u0018\u0002\n\u0002\u0010\u0000\n\u0002\b\u0003\n\u0002\u0010$\n\u0002\u0010\u000e\n\u0002\b\u0003\bÆ\u0002\u0018\u00002\u00020\u0001B\t\b\u0002¢\u0006\u0004\b\u0002\u0010\u0003J\u0010\u0010\u0007\u001a\u0004\u0018\u00010\u00062\u0006\u0010\b\u001a\u00020\u0006R\u001a\u0010\u0004\u001a\u000e\u0012\u0004\u0012\u00020\u0006\u0012\u0004\u0012\u00020\u00060\u0005X\u0082\u0004¢\u0006\u0002\n\u0000¨\u0006\t"}, d2 = {"Lcom/ivac/otpbridge/OtpParser;", "", "<init>", "()V", "wordDigits", "", "", "extract", "message", "app_debug"}, k = 1, mv = {2, 0, 0}, xi = ConstraintLayout.LayoutParams.Table.LAYOUT_CONSTRAINT_VERTICAL_CHAINSTYLE)
public final class OtpParser {
    public static final OtpParser INSTANCE = new OtpParser();
    private static final Map<String, String> wordDigits = MapsKt.mapOf(TuplesKt.to("zero", "0"), TuplesKt.to("one", "1"), TuplesKt.to("two", "2"), TuplesKt.to("three", "3"), TuplesKt.to("four", "4"), TuplesKt.to("five", "5"), TuplesKt.to("six", "6"), TuplesKt.to("seven", "7"), TuplesKt.to("eight", "8"), TuplesKt.to("nine", "9"));

    private OtpParser() {
    }

    public final String extract(String message) {
        String sequence;
        String it;
        Intrinsics.checkNotNullParameter(message, "message");
        boolean z = false;
        MatchResult matchResultFind$default = Regex.find$default(new Regex("(?<!\\d)\\d{4,8}(?!\\d)"), message, 0, 2, null);
        if (matchResultFind$default != null && (it = matchResultFind$default.getValue()) != null) {
            return it;
        }
        String wordPattern = CollectionsKt.joinToString$default(wordDigits.keySet(), "|", null, null, 0, null, null, 62, null);
        MatchResult matchResultFind$default2 = Regex.find$default(new Regex("\\b(?:" + wordPattern + ")(?:[\\s-]+(?:" + wordPattern + ")){3,7}\\b", RegexOption.IGNORE_CASE), message, 0, 2, null);
        if (matchResultFind$default2 == null || (sequence = matchResultFind$default2.getValue()) == null) {
            return null;
        }
        String otp = SequencesKt.joinToString$default(SequencesKt.mapNotNull(Regex.findAll$default(new Regex("[A-Za-z]+"), sequence, 0, 2, null), new Function1() { // from class: com.ivac.otpbridge.OtpParser$$ExternalSyntheticLambda0
            @Override // kotlin.jvm.functions.Function1
            public final Object invoke(Object obj) {
                return OtpParser.extract$lambda$1((MatchResult) obj);
            }
        }), "", null, null, 0, null, null, 62, null);
        int length = otp.length();
        if (4 <= length && length < 9) {
            z = true;
        }
        if (z) {
            return otp;
        }
        return null;
    }

    /* JADX INFO: Access modifiers changed from: private */
    public static final String extract$lambda$1(MatchResult it) {
        Intrinsics.checkNotNullParameter(it, "it");
        Map<String, String> map = wordDigits;
        String lowerCase = it.getValue().toLowerCase(Locale.ROOT);
        Intrinsics.checkNotNullExpressionValue(lowerCase, "toLowerCase(...)");
        return map.get(lowerCase);
    }
}
