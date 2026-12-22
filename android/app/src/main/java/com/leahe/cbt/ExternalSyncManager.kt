package com.leahe.cbt

import android.content.Context
import android.net.Uri
import androidx.documentfile.provider.DocumentFile
import java.io.File
import java.nio.charset.StandardCharsets

class ExternalSyncManager(
    private val context: Context?,
    private val store: LeaheStore,
    private val defaultSyncDir: File,
    private val defaultNotesDir: File,
) {
    fun getDefaultSyncDir(): File = defaultSyncDir
    fun getDefaultNotesDir(): File = defaultNotesDir

    fun syncFolder(syncDirPath: String? = null, safUriString: String? = null): ExternalSyncResult {
        val targetSafUri = safUriString?.takeIf { it.isNotBlank() }
            ?: store.getSyncConfig().external.saf_uri.takeIf { it.isNotBlank() }

        val dir = if (!syncDirPath.isNullOrBlank()) {
            File(syncDirPath)
        } else {
            val cfgDir = store.getSyncConfig().external.sync_dir
            if (cfgDir.isNotBlank()) File(cfgDir) else defaultSyncDir
        }

        val result = PortableStore.reconcileDirectory(store, dir, defaultNotesDir)

        if (targetSafUri != null && context != null) {
            val safResult = syncSafTree(context, store, Uri.parse(targetSafUri))
            result.exported += safResult.exported
            result.imported += safResult.imported
            result.updated += safResult.updated
            result.conflicts_resolved += safResult.conflicts_resolved
            result.tombstones_applied += safResult.tombstones_applied
            // Mirror SAF updates back to local sync dir too
            PortableStore.reconcileDirectory(store, dir, defaultNotesDir)
        }

        val cfg = store.getSyncConfig()
        cfg.last_sync.external = TimeUtils.utcNowIso()
        store.saveSyncConfig(cfg)
        return result
    }

    fun syncSafTree(context: Context, store: LeaheStore, treeUri: Uri): ExternalSyncResult {
        val result = ExternalSyncResult()
        val root = DocumentFile.fromTreeUri(context, treeUri) ?: return result
        val recordsDoc = findOrCreateDir(root, "records") ?: return result
        val notesDoc = findOrCreateDir(root, "notes")

        val diskBest = LinkedHashMap<String, SyncEnvelope>()
        val conflictDocs = mutableListOf<DocumentFile>()
        val seenConflictKeys = mutableSetOf<String>()

        for (entity in PortableStore.ENTITY_DIRS) {
            val entityDir = findOrCreateDir(recordsDoc, entity) ?: continue
            for (doc in entityDir.listFiles()) {
                if (!doc.isFile) continue
                val name = doc.name ?: continue
                if (!name.endsWith(".json") || name.startsWith(".tmp.")) continue
                val isConflict = name.contains(".sync-conflict-")
                val text = readDocumentText(context, doc) ?: continue
                val env = PortableStore.parseEnvelope(text)
                if (env != null) {
                    val key = "${env.entity_type}:${env.uuid}"
                    val cur = diskBest[key]
                    if (cur == null) {
                        diskBest[key] = env
                    } else if (PortableStore.isBetterEnvelope(env, cur)) {
                        diskBest[key] = env
                        seenConflictKeys.add(key)
                    } else if (isConflict) {
                        seenConflictKeys.add(key)
                    }
                    if (isConflict) {
                        conflictDocs.add(doc)
                        seenConflictKeys.add(key)
                    }
                } else if (isConflict) {
                    conflictDocs.add(doc)
                }
            }
        }

        val localRecords = store.exportSyncRecords(includeDeleted = true)
        val localByKey = localRecords.associateBy { "${it.entity_type}:${it.uuid}" }
        val toApply = mutableListOf<SyncEnvelope>()
        val toWrite = mutableListOf<SyncEnvelope>()

        for ((key, diskEnv) in diskBest) {
            val localEnv = localByKey[key]
            if (localEnv == null) {
                toApply.add(diskEnv)
            } else {
                val cmp = PortableStore.compareLww(diskEnv.updated_at, diskEnv.device_id, localEnv.updated_at, localEnv.device_id)
                if (cmp > 0) toApply.add(diskEnv) else if (cmp < 0) toWrite.add(localEnv)
            }
        }
        for ((key, localEnv) in localByKey) {
            if (!diskBest.containsKey(key)) toWrite.add(localEnv)
        }

        if (toApply.isNotEmpty()) {
            val stats = PortableStore.applySyncEnvelopes(store, toApply)
            result.imported += stats["imported"] ?: 0
            result.updated += stats["updated"] ?: 0
            result.tombstones_applied += stats["tombstones_applied"] ?: 0
        }

        val writtenKeys = mutableSetOf<String>()
        for (env in toWrite) {
            val entityDir = findOrCreateDir(recordsDoc, env.entity_type) ?: continue
            writeDocumentText(context, entityDir, "${env.uuid}.json", "application/json", PortableStore.toCanonicalJson(env))
            result.exported++
            writtenKeys.add("${env.entity_type}:${env.uuid}")
        }
        for (key in seenConflictKeys) {
            if (!writtenKeys.contains(key)) {
                val win = diskBest[key]
                val localWin = localByKey[key]
                val finalEnv = if (win != null && (localWin == null || PortableStore.compareLww(win.updated_at, win.device_id, localWin.updated_at, localWin.device_id) >= 0)) win else localWin
                if (finalEnv != null) {
                    val entityDir = findOrCreateDir(recordsDoc, finalEnv.entity_type) ?: continue
                    writeDocumentText(context, entityDir, "${finalEnv.uuid}.json", "application/json", PortableStore.toCanonicalJson(finalEnv))
                }
            }
        }

        for (doc in conflictDocs) {
            if (doc.delete()) result.conflicts_resolved++
        }

        if (notesDoc != null) {
            reconcileSafNotes(context, store, notesDoc, result)
        }

        val manifest = linkedMapOf<String, Any?>(
            "schema_version" to 1,
            "last_exported_at" to TimeUtils.utcNowIso(),
            "device_id" to store.getDeviceId(),
            "record_count" to store.exportSyncRecords(includeDeleted = true).size,
        )
        writeDocumentText(context, root, "manifest.json", "application/json", LeaheJson.toCanonicalJson(manifest))
        return result
    }

    private fun reconcileSafNotes(
        context: Context,
        store: LeaheStore,
        notesDoc: DocumentFile,
        result: ExternalSyncResult,
    ) {
        val allEntries = store.getAllEntries(includeDeleted = true)
        val byUuid = allEntries.associateBy { it.uuid.lowercase() }
        val existingNoteFiles = HashMap<String, DocumentFile>()

        for (doc in notesDoc.listFiles()) {
            if (!doc.isFile) continue
            val name = doc.name ?: continue
            if (!name.endsWith(".md") || name.startsWith(".tmp.")) continue
            val isConflict = name.contains(".sync-conflict-")
            val text = readDocumentText(context, doc) ?: continue
            val parsed = PortableStore.markdownToEntry(text, name)
            val existing = byUuid[parsed.uuid.lowercase()]
            if (existing != null) {
                if (existing.deleted) {
                    if (doc.delete()) result.tombstones_applied++
                    continue
                }
                if (isConflict) {
                    doc.delete()
                    result.conflicts_resolved++
                    continue
                }
                existingNoteFiles[existing.uuid.lowercase()] = doc
                if (PortableStore.compareLww(parsed.updatedAt, parsed.deviceId, existing.updatedAt, existing.deviceId) > 0) {
                    parsed.id = existing.id
                    parsed.uuid = existing.uuid
                    if (parsed.deviceId.isBlank()) parsed.deviceId = store.getDeviceId()
                    store.updateEntry(parsed)
                    result.updated++
                }
            } else if (!isConflict) {
                parsed.deviceId = store.getDeviceId()
                store.saveEntry(parsed)
                result.imported++
                existingNoteFiles[parsed.uuid.lowercase()] = doc
            } else {
                doc.delete()
                result.conflicts_resolved++
            }
        }

        for (entry in store.getAllEntries(includeDeleted = false)) {
            val uuid = entry.uuid.lowercase()
            if (!existingNoteFiles.containsKey(uuid)) {
                val filename = PortableStore.noteFilename(entry, useUuid8 = true)
                writeDocumentText(context, notesDoc, filename, "text/markdown", PortableStore.entryToMarkdown(entry))
            }
        }
    }

    private fun findOrCreateDir(parent: DocumentFile, name: String): DocumentFile? {
        return parent.findFile(name)?.takeIf { it.isDirectory } ?: parent.createDirectory(name)
    }

    private fun readDocumentText(context: Context, doc: DocumentFile): String? {
        return try {
            context.contentResolver.openInputStream(doc.uri)?.use { input ->
                input.readBytes().toString(StandardCharsets.UTF_8)
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun writeDocumentText(
        context: Context,
        dir: DocumentFile,
        filename: String,
        mimeType: String,
        content: String,
    ) {
        val existing = dir.findFile(filename)
        val target = existing ?: dir.createFile(mimeType, filename) ?: return
        context.contentResolver.openOutputStream(target.uri, "wt")?.use { out ->
            out.write(content.toByteArray(StandardCharsets.UTF_8))
            out.flush()
        }
    }
}
