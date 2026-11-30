package com.ivac.otpbridge.sms

import java.util.Locale

object OtpParser {
    private val numericOtpRegex = Regex("""(?<!\d)\d{4,8}(?!\d)""")

    private val wordDigits = mapOf(
        "zero" to "0",
        "one" to "1",
        "two" to "2",
        "three" to "3",
        "four" to "4",
        "five" to "5",
        "six" to "6",
        "seven" to "7",
        "eight" to "8",
        "nine" to "9",
    )

    private val wordSequenceRegex: Regex by lazy {
        val words = wordDigits.keys.joinToString("|")
        Regex("""\b(?:$words)(?:[\s-]+(?:$words)){3,7}\b""", RegexOption.IGNORE_CASE)
    }

    fun extract(message: String): String? {
        numericOtpRegex.find(message)?.value?.let { return it }

        val sequence = wordSequenceRegex.find(message)?.value ?: return null
        val otp = Regex("""[A-Za-z]+""")
            .findAll(sequence)
            .mapNotNull { wordDigits[it.value.lowercase(Locale.ROOT)] }
            .joinToString("")

        return otp.takeIf { it.length in 4..8 }
    }
}
