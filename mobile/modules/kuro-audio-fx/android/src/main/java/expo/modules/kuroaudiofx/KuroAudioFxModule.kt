package expo.modules.kuroaudiofx

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.media.audiofx.BassBoost
import android.media.audiofx.Equalizer
import android.media.audiofx.LoudnessEnhancer
import android.net.Uri
import android.os.Build
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Callable
import java.util.concurrent.Executors

class KuroAudioFxModule : Module() {
  private var equalizer: Equalizer? = null
  private var bassBoost: BassBoost? = null
  private var loudnessEnhancer: LoudnessEnhancer? = null

  private fun ensureEffects() {
    if (equalizer == null) {
      try {
        equalizer = Equalizer(0, 0)
      } catch (_: Throwable) {
      }
    }
    if (bassBoost == null) {
      try {
        bassBoost = BassBoost(0, 0)
      } catch (_: Throwable) {
      }
    }
    if (loudnessEnhancer == null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
      try {
        loudnessEnhancer = LoudnessEnhancer(0)
      } catch (_: Throwable) {
      }
    }
  }

  private fun parseHexColor(hex: String?, fallback: Int): Int {
    if (hex.isNullOrBlank()) return fallback
    return try {
      Color.parseColor(hex)
    } catch (_: Throwable) {
      fallback
    }
  }

  private fun downloadCoverBitmap(rawUrl: String?): Bitmap? {
    if (rawUrl.isNullOrBlank()) return null
    return try {
      if (rawUrl.startsWith("file://")) {
        BitmapFactory.decodeFile(Uri.parse(rawUrl).path)
      } else {
        val conn = (URL(rawUrl).openConnection() as HttpURLConnection).apply {
          connectTimeout = 7000
          readTimeout = 7000
          setRequestProperty("User-Agent", "Mozilla/5.0")
        }
        conn.inputStream.use { BitmapFactory.decodeStream(it) }
      }
    } catch (_: Throwable) {
      null
    }
  }

  override fun definition() = ModuleDefinition {
    Name("KuroAudioFx")

    AsyncFunction("getCapabilitiesAsync") {
      ensureEffects()
      val eq = equalizer
      val bands = mutableListOf<Map<String, Any>>()
      if (eq != null) {
        val numBands = eq.numberOfBands.toInt()
        val range = eq.bandLevelRange
        val minDb = (range[0] / 100.0)
        val maxDb = (range[1] / 100.0)
        for (i in 0 until numBands) {
          val hz = eq.getCenterFreq(i.toShort()) / 1000
          bands.add(
            mapOf(
              "index" to i,
              "centerHz" to hz,
              "minDb" to minDb,
              "maxDb" to maxDb
            )
          )
        }
      }
      mapOf(
        "supported" to (eq != null),
        "bassSupported" to (bassBoost != null),
        "loudnessSupported" to (loudnessEnhancer != null),
        "bands" to bands
      )
    }

    AsyncFunction("applyEqAsync") { enabled: Boolean, bandDbs: List<Double>, bassStrength: Int, loudnessMb: Int ->
      ensureEffects()
      var applied = false
      equalizer?.let { eq ->
        try {
          eq.enabled = enabled
          val count = eq.numberOfBands.toInt()
          val range = eq.bandLevelRange
          val minLevel = range[0].toInt()
          val maxLevel = range[1].toInt()
          for (i in 0 until count) {
            val db = if (i < bandDbs.size) bandDbs[i] else (bandDbs.lastOrNull() ?: 0.0)
            val millibels = (db * 100.0).toInt().coerceIn(minLevel, maxLevel).toShort()
            eq.setBandLevel(i.toShort(), millibels)
          }
          applied = true
        } catch (_: Throwable) {
        }
      }

      bassBoost?.let { bb ->
        try {
          bb.enabled = enabled && bassStrength > 0
          if (bb.strengthSupported) {
            bb.setStrength(bassStrength.coerceIn(0, 1000).toShort())
          }
        } catch (_: Throwable) {
        }
      }

      loudnessEnhancer?.let { le ->
        try {
          le.enabled = enabled && loudnessMb > 0
          le.setTargetGain(loudnessMb.coerceIn(0, 1500))
        } catch (_: Throwable) {
        }
      }
      applied
    }

    AsyncFunction("renderStoryCardAsync") { params: Map<String, Any?> ->
      val title = (params["title"] as? String).orEmpty().ifBlank { "Kuro Music" }
      val artist = (params["artist"] as? String).orEmpty().ifBlank { "Unknown Artist" }
      val lyricQuote = (params["lyricQuote"] as? String).orEmpty().trim()
      val coverUrl = params["coverUrl"] as? String
      val primaryColor = parseHexColor(params["primaryHex"] as? String, Color.parseColor("#EF4444"))
      val secondaryColor = parseHexColor(params["secondaryHex"] as? String, Color.parseColor("#1E1B4B"))
      val destUriStr = params["destUri"] as? String ?: throw IllegalArgumentException("Missing destUri")

      val width = 1080
      val height = 1920
      val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
      val canvas = Canvas(bmp)

      // Base OLED background + ambient gradients
      val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG)
      bgPaint.shader = LinearGradient(
        0f, 0f, 0f, height.toFloat(),
        Color.parseColor("#09090B"),
        secondaryColor,
        Shader.TileMode.CLAMP
      )
      canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), bgPaint)

      val glowPaint = Paint(Paint.ANTI_ALIAS_FLAG)
      glowPaint.shader = RadialGradient(
        width * 0.5f, 560f, 760f,
        Color.argb(120, Color.red(primaryColor), Color.green(primaryColor), Color.blue(primaryColor)),
        Color.TRANSPARENT,
        Shader.TileMode.CLAMP
      )
      canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), glowPaint)

      // Outer glass frame
      val frameRect = RectF(72f, 150f, width - 72f, height - 180f)
      val framePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(200, 18, 18, 22)
      }
      canvas.drawRoundRect(frameRect, 56f, 56f, framePaint)

      val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 3f
        color = Color.argb(46, 255, 255, 255)
      }
      canvas.drawRoundRect(frameRect, 56f, 56f, borderPaint)

      // Artwork box
      val artSize = 720f
      val artLeft = (width - artSize) / 2f
      val artTop = 250f
      val artRect = RectF(artLeft, artTop, artLeft + artSize, artTop + artSize)
      val coverBmp = downloadCoverBitmap(coverUrl)
      if (coverBmp != null) {
        canvas.save()
        val clipPath = Path().apply {
          addRoundRect(artRect, 42f, 42f, Path.Direction.CW)
        }
        canvas.clipPath(clipPath)
        val scaled = Bitmap.createScaledBitmap(coverBmp, artSize.toInt(), artSize.toInt(), true)
        canvas.drawBitmap(scaled, artLeft, artTop, null)
        canvas.restore()
      } else {
        val fallbackPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
          color = Color.parseColor("#18181B")
        }
        canvas.drawRoundRect(artRect, 42f, 42f, fallbackPaint)
      }

      // Title
      val textWidth = width - 220
      val titlePaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#FAFAFA")
        textSize = 54f
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
      }
      val titleLayout = StaticLayout.Builder.obtain(title, 0, title.length, titlePaint, textWidth)
        .setMaxLines(2)
        .setAlignment(Layout.Alignment.ALIGN_CENTER)
        .build()
      canvas.save()
      canvas.translate(110f, artTop + artSize + 64f)
      titleLayout.draw(canvas)
      canvas.restore()

      // Artist
      val artistPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#A1A1AA")
        textSize = 36f
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.NORMAL)
      }
      val artistY = artTop + artSize + 64f + titleLayout.height + 16f
      val artistLayout = StaticLayout.Builder.obtain(artist, 0, artist.length, artistPaint, textWidth)
        .setMaxLines(1)
        .setAlignment(Layout.Alignment.ALIGN_CENTER)
        .build()
      canvas.save()
      canvas.translate(110f, artistY)
      artistLayout.draw(canvas)
      canvas.restore()

      // Optional lyric quote box
      if (lyricQuote.isNotEmpty()) {
        val quoteTop = artistY + artistLayout.height + 54f
        val quoteRect = RectF(126f, quoteTop, width - 126f, quoteTop + 260f)
        val quoteBg = Paint(Paint.ANTI_ALIAS_FLAG).apply {
          color = Color.argb(36, 255, 255, 255)
        }
        canvas.drawRoundRect(quoteRect, 32f, 32f, quoteBg)

        val quotePaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
          color = Color.parseColor("#FAFAFA")
          textSize = 38f
          typeface = Typeface.create(Typeface.DEFAULT, Typeface.ITALIC)
        }
        val formattedQuote = "“$lyricQuote”"
        val quoteLayout = StaticLayout.Builder.obtain(
          formattedQuote,
          0,
          formattedQuote.length,
          quotePaint,
          width - 312
        )
          .setMaxLines(4)
          .setAlignment(Layout.Alignment.ALIGN_CENTER)
          .build()
        canvas.save()
        canvas.translate(156f, quoteTop + 42f)
        quoteLayout.draw(canvas)
        canvas.restore()
      }

      // Footer branding
      val brandPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = primaryColor
        textSize = 34f
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        textAlign = Paint.Align.CENTER
        letterSpacing = 0.14f
      }
      canvas.drawText("KURO MUSIC", width / 2f, height - 295f, brandPaint)

      val creditPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#71717A")
        textSize = 26f
        textAlign = Paint.Align.CENTER
      }
      canvas.drawText("Created with love by Tanmay N", width / 2f, height - 245f, creditPaint)

      val outFile = File(Uri.parse(destUriStr).path ?: throw IllegalArgumentException("Invalid destUri"))
      outFile.parentFile?.mkdirs()
      FileOutputStream(outFile).use { fos ->
        bmp.compress(Bitmap.CompressFormat.PNG, 95, fos)
      }
      bmp.recycle()
      destUriStr
    }

    AsyncFunction("shareImageUriAsync") { contentUriStr: String, caption: String ->
      val activity = appContext.currentActivity ?: return@AsyncFunction false
      val contentUri = Uri.parse(contentUriStr)
      val sendIntent = Intent(Intent.ACTION_SEND).apply {
        type = "image/png"
        putExtra(Intent.EXTRA_STREAM, contentUri)
        putExtra(Intent.EXTRA_TEXT, caption)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      val chooser = Intent.createChooser(sendIntent, "Share Now Playing Card").apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      activity.startActivity(chooser)
      true
    }

    AsyncFunction("downloadChunkedAsync") { params: Map<String, Any?> ->
      val urlStr = params["url"] as? String ?: throw IllegalArgumentException("Missing url")
      val destUriStr = params["destUri"] as? String ?: throw IllegalArgumentException("Missing destUri")
      val totalBytes = (params["totalBytes"] as? Number)?.toLong() ?: 0L
      @Suppress("UNCHECKED_CAST")
      val headers = (params["headers"] as? Map<String, Any?>)
        ?.mapValues { it.value?.toString() ?: "" }
        ?: emptyMap()

      if (totalBytes <= 0L) return@AsyncFunction false

      val outFile = File(Uri.parse(destUriStr).path ?: throw IllegalArgumentException("Invalid destUri"))
      outFile.parentFile?.mkdirs()
      if (outFile.exists()) outFile.delete()

      val chunkSize = 512L * 1024L
      val ranges = mutableListOf<Pair<Long, Long>>()
      var offset = 0L
      while (offset < totalBytes) {
        val end = minOf(totalBytes - 1L, offset + chunkSize - 1L)
        ranges.add(offset to end)
        offset = end + 1L
      }

      val pool = Executors.newFixedThreadPool(minOf(4, maxOf(1, ranges.size)))
      val raf = RandomAccessFile(outFile, "rw")
      val lock = Any()
      try {
        raf.setLength(totalBytes)
        val tasks = ranges.map { (start, end) ->
          Callable {
            val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
              connectTimeout = 10000
              readTimeout = 20000
              headers.forEach { (k, v) -> if (v.isNotEmpty()) setRequestProperty(k, v) }
              setRequestProperty("Range", "bytes=$start-$end")
            }
            val code = conn.responseCode
            if (code != 206 && code != 200) {
              throw IllegalStateException("HTTP $code")
            }
            val bytes = conn.inputStream.use { it.readBytes() }
            synchronized(lock) {
              raf.seek(start)
              raf.write(bytes)
            }
            bytes.size.toLong()
          }
        }
        val futures = pool.invokeAll(tasks)
        var sum = 0L
        for (f in futures) {
          sum += f.get()
        }
        sum > 0L
      } catch (_: Throwable) {
        try { outFile.delete() } catch (_: Throwable) {}
        false
      } finally {
        try { raf.close() } catch (_: Throwable) {}
        pool.shutdownNow()
      }
    }
  }
}
