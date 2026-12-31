package com.rollidea.cards

import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

/**
 * Ultra-fast (< 100ms), zero-WebView translucent native Quick Capture overlay for Android.
 *
 * Launched by the Right-Top Control Center Quick Settings Tile or Flomo-style Home Widget without
 * bringing MainActivity to the foreground. Supports single-line instant capture (IME Send/Done)
 * plus optional expandable body field, saving straight into the Unsorted inbox queue.
 */
class QuickCaptureActivity : AppCompatActivity() {

  private lateinit var titleInput: EditText
  private lateinit var bodyInput: EditText
  private lateinit var bodyToggleBtn: TextView
  private lateinit var saveBtn: TextView
  private var bodyExpanded = false
  private val showImeRunnable = Runnable {
    if (isFinishing || isDestroyed) return@Runnable
    val imm = getSystemService(INPUT_METHOD_SERVICE) as? InputMethodManager
    imm?.showSoftInput(titleInput, InputMethodManager.SHOW_IMPLICIT)
  }

  private fun dp(value: Int): Int {
    return TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP,
      value.toFloat(),
      resources.displayMetrics
    ).toInt()
  }

  private fun isDarkMode(): Boolean {
    val mask = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
    return mask == Configuration.UI_MODE_NIGHT_YES
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      setShowWhenLocked(true)
      setTurnScreenOn(true)
    } else {
      @Suppress("DEPRECATION")
      window.addFlags(
        WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
          WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
      )
    }

    WindowCompat.setDecorFitsSystemWindows(window, false)
    window.setSoftInputMode(
      WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE or
        WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
    )

    val dark = isDarkMode()
    val cardBg = Color.parseColor(if (dark) "#1E1E1D" else "#FAF9F5")
    val subtleBg = Color.parseColor(if (dark) "#2A2927" else "#F0EFEA")
    val borderStroke = Color.parseColor(if (dark) "#3A3936" else "#DDDCD4")
    val primaryText = Color.parseColor(if (dark) "#ECEBE4" else "#191918")
    val secondaryText = Color.parseColor(if (dark) "#B5B2A8" else "#57554E")
    val mutedText = Color.parseColor(if (dark) "#8A877E" else "#8B887F")
    val accent = Color.parseColor("#D97757")
    val accentSoft = Color.parseColor(if (dark) "#3B2821" else "#F7E5DD")

    // Full-screen scrim: tapping outside dismisses cleanly back to previous app
    val rootScrim = FrameLayout(this).apply {
      layoutParams = ViewGroup.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT
      )
      setBackgroundColor(Color.TRANSPARENT)
      setOnClickListener { finishWithoutAnimation() }
    }

    // Floating rounded card anchored smoothly above IME keyboard
    val cardContainer = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      background = GradientDrawable().apply {
        setColor(cardBg)
        cornerRadius = dp(24).toFloat()
        setStroke(dp(1), borderStroke)
      }
      elevation = dp(16).toFloat()
      setPadding(dp(18), dp(14), dp(18), dp(14))
      isClickable = true
      isFocusable = true
    }

    val cardParams = FrameLayout.LayoutParams(
      FrameLayout.LayoutParams.MATCH_PARENT,
      FrameLayout.LayoutParams.WRAP_CONTENT,
      Gravity.BOTTOM
    ).apply {
      setMargins(dp(12), dp(12), dp(12), dp(12))
    }

    // Top Micro-Header: Unsorted Pill + Expand Body Toggle + Close
    val headerRow = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT
      ).apply {
        bottomMargin = dp(8)
      }
    }

    val inboxPill = TextView(this).apply {
      text = "Unsorted"
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
      setTypeface(null, Typeface.BOLD)
      setTextColor(secondaryText)
      background = GradientDrawable().apply {
        setColor(subtleBg)
        cornerRadius = dp(99).toFloat()
      }
      setPadding(dp(10), dp(4), dp(10), dp(4))
    }
    headerRow.addView(inboxPill)

    val spacer = View(this).apply {
      layoutParams = LinearLayout.LayoutParams(0, 1, 1f)
    }
    headerRow.addView(spacer)

    bodyToggleBtn = TextView(this).apply {
      text = "补正文"
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
      setTypeface(null, Typeface.BOLD)
      setTextColor(mutedText)
      background = GradientDrawable().apply {
        setColor(subtleBg)
        cornerRadius = dp(99).toFloat()
      }
      setPadding(dp(10), dp(4), dp(10), dp(4))
      setOnClickListener {
        bodyExpanded = !bodyExpanded
        bodyInput.visibility = if (bodyExpanded) View.VISIBLE else View.GONE
        text = if (bodyExpanded) "收起正文" else "补正文"
        setTextColor(if (bodyExpanded) accent else mutedText)
        (background as? GradientDrawable)?.setColor(if (bodyExpanded) accentSoft else subtleBg)
        if (bodyExpanded) {
          bodyInput.requestFocus()
        } else {
          titleInput.requestFocus()
        }
      }
    }
    headerRow.addView(bodyToggleBtn)

    val closeBtn = TextView(this).apply {
      text = "✕"
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
      setTextColor(mutedText)
      gravity = Gravity.CENTER
      layoutParams = LinearLayout.LayoutParams(dp(30), dp(28)).apply {
        marginStart = dp(6)
      }
      setOnClickListener { finishWithoutAnimation() }
    }
    headerRow.addView(closeBtn)
    cardContainer.addView(headerRow)

    // Title Row + Save Action Button
    val titleRow = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT
      )
    }

    titleInput = EditText(this).apply {
      hint = "记一条灵感…"
      setHintTextColor(mutedText)
      setTextColor(primaryText)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 16.5f)
      setTypeface(null, Typeface.BOLD)
      background = null
      maxLines = 2
      inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
      imeOptions = EditorInfo.IME_ACTION_SEND
      layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
        marginEnd = dp(10)
      }
      setPadding(dp(2), dp(6), dp(2), dp(6))
      setOnEditorActionListener { _, actionId, _ ->
        if (actionId == EditorInfo.IME_ACTION_SEND || actionId == EditorInfo.IME_ACTION_DONE) {
          if (!bodyExpanded) {
            submitAndFinish()
          } else {
            bodyInput.requestFocus()
          }
          true
        } else {
          false
        }
      }
    }
    titleRow.addView(titleInput)

    saveBtn = TextView(this).apply {
      text = "保存"
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      setTypeface(null, Typeface.BOLD)
      setTextColor(Color.WHITE)
      gravity = Gravity.CENTER
      background = GradientDrawable().apply {
        setColor(accent)
        cornerRadius = dp(99).toFloat()
      }
      setPadding(dp(16), dp(8), dp(16), dp(8))
      alpha = 0.38f
      isEnabled = false
      setOnClickListener { submitAndFinish() }
    }
    titleRow.addView(saveBtn)
    cardContainer.addView(titleRow)

    // Optional Expandable Body Field
    bodyInput = EditText(this).apply {
      hint = "补充几句正文内容…"
      setHintTextColor(mutedText)
      setTextColor(secondaryText)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
      background = GradientDrawable().apply {
        setColor(subtleBg)
        cornerRadius = dp(14).toFloat()
      }
      gravity = Gravity.TOP or Gravity.START
      minLines = 3
      maxLines = 6
      inputType =
        InputType.TYPE_CLASS_TEXT or
          InputType.TYPE_TEXT_FLAG_MULTI_LINE or
          InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
      setPadding(dp(12), dp(10), dp(12), dp(10))
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT
      ).apply {
        topMargin = dp(10)
      }
      visibility = View.GONE
    }
    cardContainer.addView(bodyInput)

    val watcher = object : TextWatcher {
      override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
      override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
        updateSaveButtonState()
      }
      override fun afterTextChanged(s: Editable?) {}
    }
    titleInput.addTextChangedListener(watcher)
    bodyInput.addTextChangedListener(watcher)

    rootScrim.addView(cardContainer, cardParams)
    setContentView(rootScrim)

    // Keep floating card cleanly above IME keyboard + system gesture navigation bar
    ViewCompat.setOnApplyWindowInsetsListener(rootScrim) { view, windowInsets ->
      val insets = windowInsets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime()
      )
      view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
      WindowInsetsCompat.CONSUMED
    }
    ViewCompat.requestApplyInsets(rootScrim)

    titleInput.requestFocus()
    titleInput.postDelayed(showImeRunnable, 60)
  }

  override fun onDestroy() {
    if (::titleInput.isInitialized) {
      titleInput.removeCallbacks(showImeRunnable)
    }
    super.onDestroy()
  }

  private fun updateSaveButtonState() {
    val hasContent =
      titleInput.text?.toString()?.trim()?.isNotEmpty() == true ||
        bodyInput.text?.toString()?.trim()?.isNotEmpty() == true
    saveBtn.isEnabled = hasContent
    saveBtn.alpha = if (hasContent) 1f else 0.38f
  }

  private fun submitAndFinish() {
    val title = titleInput.text?.toString()?.trim().orEmpty()
    val body = bodyInput.text?.toString()?.trim().orEmpty()
    if (title.isEmpty() && body.isEmpty()) return

    val saved = QuickCaptureInbox.append(this, title, body)
    if (saved) {
      Toast.makeText(this, "已收录至 Unsorted", Toast.LENGTH_SHORT).show()
    }
    finishWithoutAnimation()
  }

  private fun finishWithoutAnimation() {
    val imm = getSystemService(INPUT_METHOD_SERVICE) as? InputMethodManager
    imm?.hideSoftInputFromWindow(titleInput.windowToken, 0)
    finish()
    @Suppress("DEPRECATION")
    overridePendingTransition(0, 0)
  }
}
