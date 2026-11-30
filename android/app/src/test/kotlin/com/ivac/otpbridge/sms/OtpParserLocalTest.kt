package com.ivac.otpbridge.sms

/** Runs on a plain JVM using synthetic messages. */
fun main() {
    val cases = listOf(
        Triple("four digits with a leading zero", "Test code: 0042.", "0042"),
        Triple("eight digits", "Test code: 01234567.", "01234567"),
        Triple("short numeric value", "Test code: 123.", null),
        Triple("long numeric value", "Test code: 123456789.", null),
        Triple("mixed-case words and separators", "Test code: Zero-One TWO\nthree.", "0123"),
        Triple("too few words", "Test code: One two three.", null),
        Triple("digits take precedence", "Test code: One two three four (9876).", "9876"),
        Triple("first numeric match", "Test codes: 1234 or 5678.", "1234"),
        Triple("no match", "Your test message is ready.", null),
        Triple("empty message", "", null),
    )

    val failures = cases.mapNotNull { (name, message, expected) ->
        val actual = OtpParser.extract(message)
        if (actual == expected) null else "$name: expected $expected, got $actual"
    }

    check(failures.isEmpty()) { failures.joinToString("\n") }
    println("${cases.size} OTP parser checks passed.")
}
