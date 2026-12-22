package com.leahe.cbt

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class SafeAreaHelperTest {

    @Test
    fun safeAreaCssAndJsInjectAllInsets() {
        val css = SafeAreaHelper.buildSafeAreaCss(topPx = 96, rightPx = 0, bottomPx = 144, leftPx = 0, density = 3.0f)
        assertTrue(css.contains("--leahe-inset-top: 32px;"))
        assertTrue(css.contains("--leahe-inset-right: 0px;"))
        assertTrue(css.contains("--leahe-inset-bottom: 48px;"))
        assertTrue(css.contains("--leahe-inset-left: 0px;"))

        val js = SafeAreaHelper.buildSafeAreaJs(topPx = 48, rightPx = 16, bottomPx = 64, leftPx = 16, density = 2.0f)
        assertTrue(js.contains("'--leahe-inset-top', '24px'"))
        assertTrue(js.contains("'--leahe-inset-right', '8px'"))
        assertTrue(js.contains("'--leahe-inset-bottom', '32px'"))
        assertTrue(js.contains("'--leahe-inset-left', '8px'"))
    }

    @Test
    fun catalogsAndWebAssetsExistAndMatchGuiDist() {
        // Test working directory in Gradle is android/app
        val projectRoot = File(".").canonicalFile.let { cur ->
            if (File(cur, "src/main/assets").exists()) cur else File(cur, "app")
        }
        val assetsDir = File(projectRoot, "src/main/assets")
        val catalogsDir = File(assetsDir, "catalogs")
        assertTrue(File(catalogsDir, "distortions.json").exists())
        assertTrue(File(catalogsDir, "emotions.json").exists())
        assertTrue(File(catalogsDir, "methods.json").exists())
        assertTrue(File(catalogsDir, "das_questions.json").exists())

        val catalogProvider = JsonCatalogProvider { rel ->
            val f = File(assetsDir, rel)
            if (f.exists()) f.readText() else null
        }
        assertEquals(13, catalogProvider.getDistortions().size)
        assertEquals(10, catalogProvider.getMethods().size)
        assertEquals(10, catalogProvider.getDasQuestions().size)
        assertTrue(catalogProvider.getDasAntidotes().isNotEmpty())
        assertTrue(catalogProvider.getEmotions().containsKey("categories"))

        // Verify assets/www/ has index.html matching ../gui/dist/index.html
        val wwwIndex = File(assetsDir, "www/index.html")
        assertTrue("assets/www/index.html must exist", wwwIndex.exists())
        val guiDistIndex = projectRoot.parentFile?.parentFile?.let { File(it, "gui/dist/index.html") }
        if (guiDistIndex != null && guiDistIndex.exists()) {
            assertEquals(guiDistIndex.readText(), wwwIndex.readText())
        }
    }
}
