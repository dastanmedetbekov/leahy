package com.leahe.cbt

import kotlin.math.roundToInt

object SafeAreaHelper {
    fun pxToCssPx(px: Int, density: Float): Int {
        if (px <= 0) return 0
        val safeDensity = if (density > 0f) density else 1f
        return (px / safeDensity).roundToInt()
    }

    fun buildSafeAreaCss(
        topPx: Int,
        rightPx: Int,
        bottomPx: Int,
        leftPx: Int,
        density: Float = 1f,
    ): String {
        val top = pxToCssPx(topPx, density)
        val right = pxToCssPx(rightPx, density)
        val bottom = pxToCssPx(bottomPx, density)
        val left = pxToCssPx(leftPx, density)
        return ":root { --leahe-inset-top: ${top}px; --leahe-inset-right: ${right}px; --leahe-inset-bottom: ${bottom}px; --leahe-inset-left: ${left}px; }"
    }

    fun buildSafeAreaJs(
        topPx: Int,
        rightPx: Int,
        bottomPx: Int,
        leftPx: Int,
        density: Float = 1f,
    ): String {
        val top = pxToCssPx(topPx, density)
        val right = pxToCssPx(rightPx, density)
        val bottom = pxToCssPx(bottomPx, density)
        val left = pxToCssPx(leftPx, density)
        return """
            (function() {
              var r = document.documentElement.style;
              r.setProperty('--leahe-inset-top', '${top}px');
              r.setProperty('--leahe-inset-right', '${right}px');
              r.setProperty('--leahe-inset-bottom', '${bottom}px');
              r.setProperty('--leahe-inset-left', '${left}px');
            })();
        """.trimIndent()
    }
}
