package com.leahe.cbt

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.nio.charset.StandardCharsets

class PortableStoreTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun canonicalJsonIsDeterministicAndSorted() {
        val env = SyncEnvelope(
            schema_version = 1,
            entity_type = "entry",
            uuid = "550e8400-e29b-41d4-a716-446655440000",
            updated_at = "2026-12-12T17:14:57.123456Z",
            device_id = "android-test1",
            deleted = false,
            deleted_at = null,
            payload = linkedMapOf(
                "z_field" to "last",
                "a_field" to "first",
                "initial_mood" to 7,
            ),
        )
        val json = PortableStore.toCanonicalJson(env)
        assertTrue(json.endsWith("\n"))
        assertTrue(json.contains("\"deleted_at\": null"))
        // Keys at root are alphabetically sorted: deleted, deleted_at, device_id, entity_type, payload, schema_version, updated_at, uuid
        val idxDeleted = json.indexOf("\"deleted\":")
        val idxDevice = json.indexOf("\"device_id\":")
        val idxPayload = json.indexOf("\"payload\":")
        val idxUuid = json.indexOf("\"uuid\":")
        assertTrue(idxDeleted < idxDevice && idxDevice < idxPayload && idxPayload < idxUuid)
        // Keys inside payload are sorted: a_field before initial_mood before z_field
        val idxA = json.indexOf("\"a_field\":")
        val idxMood = json.indexOf("\"initial_mood\":")
        val idxZ = json.indexOf("\"z_field\":")
        assertTrue(idxA < idxMood && idxMood < idxZ)
    }

    @Test
    fun lwwMergeAndTombstoneConvergence() {
        val storeA = InMemoryLeaheStore("device-a")
        val storeB = InMemoryLeaheStore("device-b")
        val syncDir = tempFolder.newFolder("sync")

        // Create entry on A
        val e = MoodEntry(
            situation = "Initial thought on A",
            initialMood = 4,
            primaryEmotion = "Anxious",
            entryType = "cbt_record",
            distortions = listOf("catastrophizing"),
        )
        storeA.saveEntry(e)
        PortableStore.reconcileDirectory(storeA, syncDir)

        // B syncs and receives it
        val resB1 = PortableStore.reconcileDirectory(storeB, syncDir)
        assertEquals(1, resB1.imported)
        assertEquals(1, storeB.countEntries())
        val bEntry = storeB.getEntryByUuid(e.uuid)!!
        assertEquals("Initial thought on A", bEntry.situation)

        // B deletes it (newer tombstone)
        Thread.sleep(5)
        assertTrue(storeB.deleteEntry(bEntry.id!!))
        PortableStore.reconcileDirectory(storeB, syncDir)

        // A syncs and converges to tombstone
        val resA2 = PortableStore.reconcileDirectory(storeA, syncDir)
        assertEquals(1, resA2.tombstones_applied)
        assertEquals(0, storeA.countEntries())
        assertNull(storeA.getEntryByUuid(e.uuid))

        // Older edit cannot resurrect newer tombstone
        val staleEdit = SyncEnvelope(
            schema_version = 1,
            entity_type = "entry",
            uuid = e.uuid,
            updated_at = "2020-01-01T00:00:00.000000Z",
            device_id = "device-z",
            deleted = false,
            deleted_at = null,
            payload = mapOf("situation" to "Stale edit", "initial_mood" to 9),
        )
        assertEquals(UpsertOutcome.SKIPPED, storeA.upsertSyncRecord(staleEdit))
        assertEquals(0, storeA.countEntries())
    }

    @Test
    fun syncthingConflictResolutionAndMarkdownNotesSync() {
        val store = InMemoryLeaheStore("device-main")
        val syncDir = tempFolder.newFolder("syncthing")
        PortableStore.ensureSyncDirs(syncDir)

        val uuid = "11111111-2222-3333-4444-555555555555"
        val olderEnv = SyncEnvelope(
            schema_version = 1,
            entity_type = "entry",
            uuid = uuid,
            updated_at = "2026-12-12T10:00:00.000000Z",
            device_id = "device-1",
            deleted = false,
            payload = mapOf(
                "timestamp" to "2026-12-12T10:00:00",
                "entry_type" to "quick",
                "initial_mood" to 4,
                "primary_emotion" to "Anxious",
                "emotion_intensity_initial" to 70,
                "situation" to "Older version",
            ),
        )
        val newerConflictEnv = SyncEnvelope(
            schema_version = 1,
            entity_type = "entry",
            uuid = uuid,
            updated_at = "2026-12-12T12:00:00.000000Z",
            device_id = "device-2",
            deleted = false,
            payload = mapOf(
                "timestamp" to "2026-12-12T10:00:00",
                "entry_type" to "quick",
                "initial_mood" to 8,
                "primary_emotion" to "Calm",
                "emotion_intensity_initial" to 20,
                "situation" to "Newer winning version",
            ),
        )

        val entryDir = File(syncDir, "records/entry")
        File(entryDir, "$uuid.json").writeText(PortableStore.toCanonicalJson(olderEnv), StandardCharsets.UTF_8)
        val conflictFile = File(entryDir, "$uuid.sync-conflict-20261212-120000-ABCDEF.json")
        conflictFile.writeText(PortableStore.toCanonicalJson(newerConflictEnv), StandardCharsets.UTF_8)

        val result = PortableStore.reconcileDirectory(store, syncDir)
        assertTrue(result.conflicts_resolved >= 1)
        assertFalse("Conflict file should be deleted after LWW merge", conflictFile.exists())

        val merged = store.getEntryByUuid(uuid)
        assertNotNull(merged)
        assertEquals("Newer winning version", merged!!.situation)
        assertEquals(8, merged.initialMood)

        // Canonical JSON on disk should now have the winning content
        val diskWinner = PortableStore.parseEnvelope(File(entryDir, "$uuid.json").readText(StandardCharsets.UTF_8))!!
        assertEquals("Newer winning version", diskWinner.payload["situation"])

        // Markdown note file should be created in notes/ and round-trip cleanly
        val notesDir = File(syncDir, "notes")
        val mdFiles = notesDir.listFiles { f -> f.name.endsWith(".md") }!!
        assertEquals(1, mdFiles.size)
        val parsedMd = PortableStore.markdownToEntry(mdFiles[0].readText(StandardCharsets.UTF_8))
        assertEquals(uuid, parsedMd.uuid)
        assertEquals("Newer winning version", parsedMd.situation)
    }

    @Test
    fun reconcileOverwritesStaleMarkdownFileWhenDbIsNewer() {
        val store = InMemoryLeaheStore("device-md")
        val syncDir = tempFolder.newFolder("stale_md_sync")

        val entry = MoodEntry(
            situation = "Original title",
            initialMood = 4,
            primaryEmotion = "Anxious",
            notes = "Initial notes",
        )
        store.saveEntry(entry)
        PortableStore.reconcileDirectory(store, syncDir)

        val notesDir = File(syncDir, "notes")
        val mdFile = notesDir.listFiles { f -> f.name.endsWith(".md") }!!.single()
        assertTrue(mdFile.readText(StandardCharsets.UTF_8).contains("Initial notes"))

        // Update DB entry so DB is newer than the existing .md file on disk
        Thread.sleep(10)
        val updated = store.getEntry(entry.id!!)!!
        updated.notes = "Updated notes from DB"
        store.updateEntry(updated)

        PortableStore.reconcileDirectory(store, syncDir)
        val refreshedText = mdFile.readText(StandardCharsets.UTF_8)
        assertTrue("Stale .md file must be overwritten when DB is newer", refreshedText.contains("Updated notes from DB"))
    }

    @Test
    fun restoreAllRestoresDeletedRecordsUnconditionally() {
        val store = InMemoryLeaheStore("device-restore")
        val entry = MoodEntry(situation = "Before backup", initialMood = 6, primaryEmotion = "Calm")
        val entryId = store.saveEntry(entry)
        val backup = store.backupAll()

        // Delete after backup (tombstone has newer updated_at than backup)
        Thread.sleep(10)
        assertTrue(store.deleteEntry(entryId))
        assertEquals(0, store.countEntries())

        store.restoreAll(backup)
        assertEquals(1, store.countEntries())
        assertEquals("Before backup", store.getEntryByUuid(entry.uuid)?.situation)
    }

    @Test
    fun exportOmitsRawIntegerFksAndHealsOutOfOrderChildFks() {
        val store = InMemoryLeaheStore("device-fk")
        val ladder = ExposureLadder(fearTheme = "Heights")
        val ladderId = store.saveLadder(ladder)
        val step = ExposureStep(ladderId = ladderId, ladderUuid = ladder.uuid, stepOrder = 1, description = "Balcony", targetSuds = 40)
        store.saveExposureStep(step)

        val exportedSteps = store.exportSyncRecords(entityType = "exposure_step")
        assertEquals(1, exportedSteps.size)
        assertFalse(exportedSteps[0].payload.containsKey("ladder_id"))
        assertEquals(ladder.uuid, exportedSteps[0].payload["ladder_uuid"])

        // Upsert child step before parent ladder on a fresh store; remote integer IDs must not leak
        val store2 = InMemoryLeaheStore("device-fk-2")
        val childEnv = exportedSteps[0].copy(
            payload = exportedSteps[0].payload + mapOf("ladder_id" to 999L),
        )
        store2.upsertSyncRecord(childEnv)
        assertEquals(0L, store2.listExposureSteps().single().ladderId)

        val ladderEnv = store.exportSyncRecords(entityType = "ladder").single()
        store2.upsertSyncRecord(ladderEnv)
        val healedLadder = store2.listLadders().single()
        assertEquals(1, healedLadder.steps.size)
        assertEquals(healedLadder.id, healedLadder.steps.single().ladderId)
    }
}
