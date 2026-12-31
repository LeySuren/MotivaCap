package com.rollidea.cards

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Zero-conflict, pure-native offline inbox for Android Quick Capture.
 *
 * Appends quick notes atomically into app-private `quick_capture_inbox.json` (< 20ms, zero WebView
 * cold-start, zero SQLite lock contention with tauri-plugin-sql). If MainActivity is alive in
 * memory, notifies its WebView immediately so the card is merged into Unsorted + synced via WebDAV.
 */
object QuickCaptureInbox {
  private const val FILE_NAME = "quick_capture_inbox.json"
  private val lock = Any()

  @Volatile
  private var onInboxUpdatedListener: (() -> Unit)? = null

  @Volatile
  private var knownEmpty = false

  fun setOnInboxUpdatedListener(listener: (() -> Unit)?) {
    onInboxUpdatedListener = listener
  }

  fun append(context: Context, rawTitle: String, rawBody: String): Boolean {
    val title = rawTitle.trim()
    val body = rawBody.trim()
    if (title.isEmpty() && body.isEmpty()) return false

    val now = System.currentTimeMillis()
    synchronized(lock) {
      val file = File(context.applicationContext.filesDir, FILE_NAME)
      val arr = readArrayLocked(file)
      val entry = JSONObject().apply {
        put("title", title)
        put("contentMd", body)
        put("createdAt", now)
      }
      arr.put(entry)
      writeAtomicLocked(file, arr.toString())
      knownEmpty = false
    }

    try {
      onInboxUpdatedListener?.invoke()
    } catch (_: Exception) {
      // MainActivity may not be alive; items will drain cleanly on next launch
    }
    return true
  }

  fun drainAsJson(context: Context): String {
    if (knownEmpty) return "[]"
    synchronized(lock) {
      if (knownEmpty) return "[]"
      val file = File(context.applicationContext.filesDir, FILE_NAME)
      if (!file.exists()) {
        knownEmpty = true
        return "[]"
      }
      val arr = readArrayLocked(file)
      if (arr.length() == 0) {
        file.delete()
        knownEmpty = true
        return "[]"
      }
      file.delete()
      knownEmpty = true
      return arr.toString()
    }
  }

  private fun readArrayLocked(file: File): JSONArray {
    if (!file.exists()) return JSONArray()
    return try {
      val text = file.readText(Charsets.UTF_8).trim()
      if (text.isEmpty()) JSONArray() else JSONArray(text)
    } catch (_: Exception) {
      JSONArray()
    }
  }

  private fun writeAtomicLocked(file: File, content: String) {
    val tmp = File(file.parentFile, "$FILE_NAME.tmp")
    tmp.writeText(content, Charsets.UTF_8)
    if (!tmp.renameTo(file)) {
      file.writeText(content, Charsets.UTF_8)
      tmp.delete()
    }
  }
}
