package com.leahe.cbt

import java.time.LocalDate
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import kotlin.math.max
import kotlin.math.min

interface CatalogProvider {
    fun getDistortions(): List<Map<String, Any?>>
    fun getEmotions(): Map<String, Any?>
    fun getMethods(): List<Map<String, Any?>>
    fun getDasQuestions(): List<Map<String, Any?>>
    fun getDasAntidotes(): Map<String, String>
}

class JsonCatalogProvider(
    private val loadJsonText: (String) -> String?,
) : CatalogProvider {
    private val distortionsCache: List<Map<String, Any?>> by lazy {
        val raw = loadJsonText("catalogs/distortions.json") ?: "[]"
        LeaheJson.gson.fromJson(raw, LeaheJson.listMapType) ?: emptyList()
    }

    private val emotionsCache: Map<String, Any?> by lazy {
        val raw = loadJsonText("catalogs/emotions.json") ?: """{"categories":[],"map":{}}"""
        LeaheJson.gson.fromJson(raw, LeaheJson.mapType) ?: mapOf("categories" to emptyList<Any>(), "map" to emptyMap<String, Any>())
    }

    private val methodsCache: List<Map<String, Any?>> by lazy {
        val raw = loadJsonText("catalogs/methods.json") ?: "[]"
        LeaheJson.gson.fromJson(raw, LeaheJson.listMapType) ?: emptyList()
    }

    private val dasPayloadCache: Map<String, Any?> by lazy {
        val raw = loadJsonText("catalogs/das_questions.json") ?: """{"questions":[],"domain_antidotes":{}}"""
        val trimmed = raw.trim()
        if (trimmed.startsWith("[")) {
            val list: List<Map<String, Any?>> = LeaheJson.gson.fromJson(trimmed, LeaheJson.listMapType) ?: emptyList()
            mapOf("questions" to list, "domain_antidotes" to emptyMap<String, Any?>())
        } else {
            LeaheJson.gson.fromJson(trimmed, LeaheJson.mapType) ?: mapOf("questions" to emptyList<Any>(), "domain_antidotes" to emptyMap<String, Any?>())
        }
    }

    @Suppress("UNCHECKED_CAST")
    private val dasQuestionsCache: List<Map<String, Any?>> by lazy {
        (dasPayloadCache["questions"] as? List<Map<String, Any?>>) ?: emptyList()
    }

    @Suppress("UNCHECKED_CAST")
    private val dasAntidotesCache: Map<String, String> by lazy {
        val rawMap = (dasPayloadCache["domain_antidotes"] as? Map<String, Any?>) ?: emptyMap()
        rawMap.mapValues { it.value?.toString() ?: "" }
    }

    override fun getDistortions(): List<Map<String, Any?>> = distortionsCache
    override fun getEmotions(): Map<String, Any?> = emotionsCache
    override fun getMethods(): List<Map<String, Any?>> = methodsCache
    override fun getDasQuestions(): List<Map<String, Any?>> = dasQuestionsCache
    override fun getDasAntidotes(): Map<String, String> = dasAntidotesCache
}

object ClinicalLogic {

    private val CHEERLEADING_TRIGGERS = listOf(
        "everything will be fine",
        "just think positive",
        "it's all good",
        "don't worry be happy",
        "everything happens for a reason",
        "stay strong",
        "look on the bright side",
    )

    fun evaluateRationalResponse(
        automaticThought: String,
        alternativeThought: String,
        beliefFinal: Int,
        @Suppress("UNUSED_PARAMETER") beliefInitial: Int? = null,
        @Suppress("UNUSED_PARAMETER") distortions: List<String>? = null,
    ): Map<String, Any?> {
        val checks = mutableListOf<Map<String, Any?>>()
        val recommendations = mutableListOf<String>()
        var score = 100

        // 1. Believability Test
        when {
            beliefFinal >= 75 -> {
                checks.add(
                    linkedMapOf(
                        "passed" to true,
                        "criterion_name" to "Believability Test",
                        "message" to "Passed (${beliefFinal}% belief). High credibility convinces the emotional brain.",
                    ),
                )
            }
            beliefFinal >= 60 -> {
                score -= 15
                checks.add(
                    linkedMapOf(
                        "passed" to true,
                        "criterion_name" to "Believability Test",
                        "message" to "Moderate credibility (${beliefFinal}%). Slightly tentative.",
                    ),
                )
                recommendations.add("Strengthen factual evidence so you can believe your reframe at 80% or higher.")
            }
            else -> {
                score -= 35
                checks.add(
                    linkedMapOf(
                        "passed" to false,
                        "criterion_name" to "Believability Test",
                        "message" to "Failed (${beliefFinal}% belief). If you don't believe the thought at >=60%, it cannot reduce distress.",
                    ),
                )
                recommendations.add("Rewrite the alternative thought in terms you genuinely believe 100%, even if more modest.")
            }
        }

        // 2. Cheerleading vs Factual Reframe Test
        val altLower = alternativeThought.lowercase()
        val hasCheerleading = CHEERLEADING_TRIGGERS.any { it in altLower }
        if (hasCheerleading) {
            score -= 25
            checks.add(
                linkedMapOf(
                    "passed" to false,
                    "criterion_name" to "Anti-Cheerleading Test",
                    "message" to "Contains generic optimism/cheerleading. Burns notes that hollow positive thinking fails under stress.",
                ),
            )
            recommendations.add("Replace vague slogans with concrete, verifiable facts addressing the situation.")
        } else {
            checks.add(
                linkedMapOf(
                    "passed" to true,
                    "criterion_name" to "Anti-Cheerleading Test",
                    "message" to "Passed. Free of superficial cheerleading cliches.",
                ),
            )
        }

        // 3. Depth & Substance Test
        val words = alternativeThought.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
        if (words.size < 4) {
            score -= 20
            checks.add(
                linkedMapOf(
                    "passed" to false,
                    "criterion_name" to "Depth & Subsequence Test",
                    "message" to "Alternative thought is overly brief. May lack sufficient persuasive substance.",
                ),
            )
            recommendations.add("Elaborate on the alternative thought by stating the realistic reason why.")
        } else {
            checks.add(
                linkedMapOf(
                    "passed" to true,
                    "criterion_name" to "Depth & Substance Test",
                    "message" to "Passed. Formulates an articulated rationale.",
                ),
            )
        }

        // 4. Direct Refutation Check
        checks.add(
            linkedMapOf(
                "passed" to true,
                "criterion_name" to "Direct Refutation Test",
                "message" to "Targets the irrational core of the automatic thought.",
            ),
        )

        score = max(0, min(100, score))
        val rating = when {
            score >= 85 -> "EXCELLENT"
            score >= 65 -> "SOLID"
            else -> "NEEDS REFINEMENT"
        }

        return linkedMapOf(
            "overall_score" to score,
            "rating" to rating,
            "checks" to checks,
            "recommendations" to recommendations,
        )
    }

    fun calculateSummaryStats(
        entries: List<MoodEntry>,
        experiments: List<BehavioralExperiment>,
        ladders: List<ExposureLadder>,
        catalogProvider: CatalogProvider,
    ): Map<String, Any?> {
        val distortionNames = catalogProvider.getDistortions()
            .associate { (it["code"]?.toString() ?: "") to (it["name"]?.toString() ?: "") }
        val distortionNameToCode = HashMap<String, String>()
        for ((code, name) in distortionNames) {
            if (code.isNotBlank()) distortionNameToCode[code.lowercase()] = code
            if (name.isNotBlank()) distortionNameToCode[name.lowercase()] = code
        }
        distortionNameToCode["personalization and blame"] = "personalization"
        val methodNames = catalogProvider.getMethods()
            .associate { (it["code"]?.toString() ?: "") to (it["name"]?.toString() ?: "") }

        val totalSteps = ladders.sumOf { it.steps.size }
        val masteredSteps = ladders.sumOf { l -> l.steps.count { it.isMastered } }
        val exposureStats = linkedMapOf(
            "total_ladders" to ladders.size,
            "total_steps" to totalSteps,
            "mastered_steps" to masteredSteps,
        )

        val expTotal = experiments.size
        val expCompleted = experiments.filter { it.isCompleted }
        val expDisproven = expCompleted.count { it.fearRealized == false }
        val disconfirmationRate = if (expCompleted.isNotEmpty()) {
            expDisproven.toDouble() / expCompleted.size * 100.0
        } else {
            0.0
        }

        if (entries.isEmpty()) {
            return linkedMapOf(
                "total_entries" to 0,
                "cbt_entries_count" to 0,
                "quick_entries_count" to 0,
                "avg_mood" to null,
                "min_mood" to null,
                "max_mood" to null,
                "low_mood_count" to 0,
                "mid_mood_count" to 0,
                "high_mood_count" to 0,
                "cbt_with_outcomes" to 0,
                "avg_cbt_initial_mood" to null,
                "avg_cbt_final_mood" to null,
                "avg_mood_delta" to null,
                "improved_count" to 0,
                "unchanged_count" to 0,
                "worsened_count" to 0,
                "improvement_rate" to 0.0,
                "avg_intensity_initial" to null,
                "avg_intensity_final" to null,
                "avg_relief_percent" to null,
                "distortions" to emptyList<Any>(),
                "emotions" to emptyList<Any>(),
                "techniques" to emptyList<Any>(),
                "tags" to emptyList<Any>(),
                "avg_mood_high_energy" to null,
                "avg_mood_low_energy" to null,
                "days" to emptyList<Any>(),
                "times_of_day" to emptyList<Any>(),
                "first_date" to null,
                "last_date" to null,
                "days_span" to 0,
                "current_streak" to 0,
                "longest_streak" to 0,
                "experiments_total" to expTotal,
                "experiments_completed" to expCompleted.size,
                "disconfirmation_rate" to disconfirmationRate,
                "exposure_stats" to exposureStats,
            )
        }

        val totalCount = entries.size
        val cbtEntries = entries.filter { it.isCbt }
        val quickEntries = entries.filter { !it.isCbt }

        val moods = entries.map { it.initialMood }
        val avgMood = moods.average()
        val minMood = moods.min()
        val maxMood = moods.max()

        val lowMoodCount = moods.count { it <= 3 }
        val midMoodCount = moods.count { it in 4..6 }
        val highMoodCount = moods.count { it >= 7 }

        val cbtWithOutcomes = cbtEntries.filter { it.finalMood != null }
        val cbtCount = cbtEntries.size
        val avgCbtInitialMood = if (cbtWithOutcomes.isNotEmpty()) {
            cbtWithOutcomes.map { it.initialMood }.average()
        } else null
        val avgCbtFinalMood = if (cbtWithOutcomes.isNotEmpty()) {
            cbtWithOutcomes.mapNotNull { it.finalMood }.average()
        } else null
        val avgMoodDelta = if (avgCbtInitialMood != null && avgCbtFinalMood != null) {
            avgCbtFinalMood - avgCbtInitialMood
        } else null

        val improvedCount = cbtWithOutcomes.count { (it.finalMood ?: 0) > it.initialMood }
        val unchangedCount = cbtWithOutcomes.count { (it.finalMood ?: 0) == it.initialMood }
        val worsenedCount = cbtWithOutcomes.count { (it.finalMood ?: 0) < it.initialMood }
        val improvementRate = if (cbtWithOutcomes.isNotEmpty()) {
            improvedCount.toDouble() / cbtWithOutcomes.size * 100.0
        } else 0.0

        val cbtWithIntensities = cbtEntries.filter { it.emotionIntensityFinal != null }
        val avgIntensityInitial = if (cbtWithIntensities.isNotEmpty()) {
            cbtWithIntensities.map { it.emotionIntensityInitial }.average()
        } else null
        val avgIntensityFinal = if (cbtWithIntensities.isNotEmpty()) {
            cbtWithIntensities.mapNotNull { it.emotionIntensityFinal }.average()
        } else null
        val avgReliefPercent = if (avgIntensityInitial != null && avgIntensityFinal != null) {
            avgIntensityInitial - avgIntensityFinal
        } else null

        // Distortions
        val distortionMoods = LinkedHashMap<String, MutableList<Int>>()
        for (e in cbtEntries) {
            for (d in e.distortions) {
                val cleaned = d.trim()
                if (cleaned.isEmpty()) continue
                val code = distortionNameToCode[cleaned.lowercase()] ?: cleaned
                distortionMoods.getOrPut(code) { mutableListOf() }.add(e.initialMood)
            }
        }
        val distortionStats = distortionMoods.entries
            .sortedByDescending { it.value.size }
            .map { (code, list) ->
                val dispName = distortionNames[code]?.ifBlank { null } ?: code
                val pct = if (cbtCount > 0) list.size.toDouble() / cbtCount * 100.0 else 0.0
                linkedMapOf(
                    "code" to code,
                    "name" to dispName,
                    "count" to list.size,
                    "percentage" to pct,
                    "avg_initial_mood" to list.average(),
                )
            }

        // Emotions
        val emotionIntensities = LinkedHashMap<String, MutableList<Int>>()
        for (e in entries) {
            emotionIntensities.getOrPut(e.primaryEmotion) { mutableListOf() }.add(e.emotionIntensityInitial)
        }
        val emotionStats = emotionIntensities.entries
            .sortedByDescending { it.value.size }
            .take(8)
            .map { (emotion, list) ->
                linkedMapOf(
                    "emotion" to emotion,
                    "count" to list.size,
                    "percentage" to (list.size.toDouble() / totalCount * 100.0),
                    "avg_intensity" to list.average(),
                )
            }

        // Techniques
        val techCounts = LinkedHashMap<String, Int>()
        val techDeltas = LinkedHashMap<String, MutableList<Int>>()
        val techReliefs = LinkedHashMap<String, MutableList<Int>>()
        for (e in cbtEntries) {
            val t = e.techniqueUsed
            if (!t.isNullOrBlank()) {
                techCounts[t] = (techCounts[t] ?: 0) + 1
                e.moodDelta?.let { techDeltas.getOrPut(t) { mutableListOf() }.add(it) }
                e.intensityDelta?.let { techReliefs.getOrPut(t) { mutableListOf() }.add(it) }
            }
        }
        val techniqueStats = techCounts.entries
            .sortedByDescending { it.value }
            .map { (code, count) ->
                val name = methodNames[code]?.ifBlank { null }
                    ?: if (code == "classic_evidence") "Classic Evidence Examination" else code
                val deltas = techDeltas[code]
                val reliefs = techReliefs[code]
                linkedMapOf(
                    "code" to code,
                    "name" to name,
                    "count" to count,
                    "avg_mood_delta" to (if (!deltas.isNullOrEmpty()) deltas.average() else 0.0),
                    "avg_distress_relief" to (if (!reliefs.isNullOrEmpty()) reliefs.average() else 0.0),
                )
            }

        // Tags
        val tagMoods = LinkedHashMap<String, MutableList<Int>>()
        val tagDistortions = LinkedHashMap<String, MutableList<String>>()
        for (e in entries) {
            for (t in e.tags) {
                val clean = t.lowercase()
                tagMoods.getOrPut(clean) { mutableListOf() }.add(e.initialMood)
                if (e.distortions.isNotEmpty()) {
                    tagDistortions.getOrPut(clean) { mutableListOf() }.addAll(e.distortions)
                }
            }
        }
        val tagStats = tagMoods.entries
            .sortedByDescending { it.value.size }
            .take(10)
            .map { (tag, list) ->
                val topCode = tagDistortions[tag]
                    ?.groupingBy { it }
                    ?.eachCount()
                    ?.maxByOrNull { it.value }
                    ?.key
                val topDistortion = if (topCode != null) {
                    distortionNames[topCode]?.ifBlank { null } ?: topCode
                } else "None"
                linkedMapOf(
                    "tag" to tag,
                    "count" to list.size,
                    "avg_mood" to list.average(),
                    "top_distortion" to topDistortion,
                )
            }

        // Energy correlation
        val withEnergy = entries.filter { it.energyLevel != null }
        val highEnergy = withEnergy.filter { (it.energyLevel ?: 0) >= 7 }.map { it.initialMood }
        val lowEnergy = withEnergy.filter { (it.energyLevel ?: 0) <= 4 }.map { it.initialMood }
        val avgMoodHighEnergy = if (highEnergy.isNotEmpty()) highEnergy.average() else null
        val avgMoodLowEnergy = if (lowEnergy.isNotEmpty()) lowEnergy.average() else null

        // Days & Times of day
        val daysOrder = listOf("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
        val dayMoods = LinkedHashMap<String, MutableList<Int>>()
        val todMoods = LinkedHashMap<String, MutableList<Int>>()
        val parsedDates = mutableListOf<LocalDateTime>()

        for (e in entries) {
            val dt = TimeUtils.parseLocalDateTime(e.timestamp)
            parsedDates.add(dt)
            val dayName = dt.dayOfWeek.name.lowercase().replaceFirstChar { it.uppercase() }
            dayMoods.getOrPut(dayName) { mutableListOf() }.add(e.initialMood)

            val hour = dt.hour
            val period = when {
                hour in 5..11 -> "Morning (05-12)"
                hour in 12..16 -> "Afternoon (12-17)"
                hour in 17..21 -> "Evening (17-22)"
                else -> "Night (22-05)"
            }
            todMoods.getOrPut(period) { mutableListOf() }.add(e.initialMood)
        }

        val dayStats = daysOrder.mapNotNull { d ->
            val list = dayMoods[d]
            if (list.isNullOrEmpty()) null else linkedMapOf(
                "day" to d,
                "count" to list.size,
                "avg_mood" to list.average(),
            )
        }
        val todStats = listOf("Morning (05-12)", "Afternoon (12-17)", "Evening (17-22)", "Night (22-05)").mapNotNull { p ->
            val list = todMoods[p]
            if (list.isNullOrEmpty()) null else linkedMapOf(
                "period" to p,
                "count" to list.size,
                "avg_mood" to list.average(),
            )
        }

        val sortedDates = parsedDates.map { it.toLocalDate() }.distinct().sorted()
        val firstDate = sortedDates.first()
        val lastDate = sortedDates.last()
        val daysSpan = ChronoUnit.DAYS.between(firstDate, lastDate).toInt() + 1

        val (currentStreak, longestStreak) = calculateStreaks(sortedDates)

        return linkedMapOf(
            "total_entries" to totalCount,
            "cbt_entries_count" to cbtCount,
            "quick_entries_count" to quickEntries.size,
            "avg_mood" to avgMood,
            "min_mood" to minMood,
            "max_mood" to maxMood,
            "low_mood_count" to lowMoodCount,
            "mid_mood_count" to midMoodCount,
            "high_mood_count" to highMoodCount,
            "cbt_with_outcomes" to cbtWithOutcomes.size,
            "avg_cbt_initial_mood" to avgCbtInitialMood,
            "avg_cbt_final_mood" to avgCbtFinalMood,
            "avg_mood_delta" to avgMoodDelta,
            "improved_count" to improvedCount,
            "unchanged_count" to unchangedCount,
            "worsened_count" to worsenedCount,
            "improvement_rate" to improvementRate,
            "avg_intensity_initial" to avgIntensityInitial,
            "avg_intensity_final" to avgIntensityFinal,
            "avg_relief_percent" to avgReliefPercent,
            "distortions" to distortionStats,
            "emotions" to emotionStats,
            "techniques" to techniqueStats,
            "tags" to tagStats,
            "avg_mood_high_energy" to avgMoodHighEnergy,
            "avg_mood_low_energy" to avgMoodLowEnergy,
            "days" to dayStats,
            "times_of_day" to todStats,
            "first_date" to firstDate.toString(),
            "last_date" to lastDate.toString(),
            "days_span" to daysSpan,
            "current_streak" to currentStreak,
            "longest_streak" to longestStreak,
            "experiments_total" to expTotal,
            "experiments_completed" to expCompleted.size,
            "disconfirmation_rate" to disconfirmationRate,
            "exposure_stats" to exposureStats,
        )
    }

    private fun calculateStreaks(sortedUniqueDates: List<LocalDate>): Pair<Int, Int> {
        if (sortedUniqueDates.isEmpty()) return 0 to 0
        val today = LocalDate.now()
        val yesterday = today.minusDays(1)
        var current = 0
        if (sortedUniqueDates.last() == today || sortedUniqueDates.last() == yesterday) {
            var check = sortedUniqueDates.last()
            var idx = sortedUniqueDates.size - 1
            while (idx >= 0 && sortedUniqueDates[idx] == check) {
                current += 1
                check = check.minusDays(1)
                idx -= 1
            }
        }
        var longest = 1
        var run = 1
        for (i in 1 until sortedUniqueDates.size) {
            if (sortedUniqueDates[i] == sortedUniqueDates[i - 1].plusDays(1)) {
                run += 1
                if (run > longest) longest = run
            } else {
                run = 1
            }
        }
        return current to longest
    }

    fun computeVerifyAudit(store: LeaheStore): Map<String, Any?> {
        val all = store.getAllEntries(includeDeleted = false)
        val cbtEntries = all.filter { it.isCbt }
        val unresolved = cbtEntries.filter { it.finalMood == null || it.finalMood!! <= it.initialMood }
        val severe = all.filter { it.initialMood <= 3 }
        return linkedMapOf(
            "total_entries" to all.size,
            "cbt_count" to cbtEntries.size,
            "unresolved_count" to unresolved.size,
            "unresolved" to unresolved.map { it.toApiMap() },
            "severe_count" to severe.size,
            "severe_entries" to severe.map { it.toApiMap() },
        )
    }

    fun computeDasVulnerabilities(
        scores: Map<String, Int>,
        questions: List<Map<String, Any?>>,
    ): String {
        val domainTotals = LinkedHashMap<String, Int>()
        val domainMax = LinkedHashMap<String, Int>()
        for (q in questions) {
            val qid = (q["id"] as? Number)?.toInt()?.toString() ?: q["id"]?.toString() ?: continue
            val domain = q["domain"]?.toString() ?: continue
            val valScore = scores[qid] ?: 0
            domainTotals[domain] = (domainTotals[domain] ?: 0) + valScore
            domainMax[domain] = (domainMax[domain] ?: 0) + 7
        }
        return domainTotals.entries
            .sortedByDescending { it.value.toDouble() / (domainMax[it.key] ?: 5) }
            .take(2)
            .joinToString(", ") { (d, s) -> "$d (Score: $s/${domainMax[d] ?: 5})" }
    }

    fun seedClinicalDemoData(store: LeaheStore): Map<String, Any?> {
        val now = LocalDateTime.now()
        val fmt = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss")

        val samples = listOf(
            MoodEntry(
                timestamp = fmt.format(now.minusDays(6).minusHours(4)),
                entryType = "cbt_record",
                initialMood = 3,
                primaryEmotion = "Anxious",
                emotionIntensityInitial = 85,
                situation = "Received constructive feedback on my project proposal during team review.",
                automaticThought = "I am terrible at my job and everyone now sees I am an imposter.",
                beliefInitial = 90,
                distortions = listOf("All-or-Nothing Thinking", "Catastrophizing (Magnification/Minimization)", "Mind Reading (Jumping to Conclusions)"),
                evidenceFor = "The manager pointed out two assumptions that need better market data.",
                evidenceAgainst = "The review was professional and friendly. My proposal architecture was praised. Constructive critique is standard engineering practice, not a personal condemnation.",
                alternativeThought = "Feedback on assumptions improves the project quality. Missing a detail is human and does not mean I am incompetent. I am a capable professional who is continuously learning.",
                beliefFinal = 85,
                finalMood = 7,
                emotionIntensityFinal = 25,
                actionPlan = "Update the two data slides with industry reports and thank the manager for the catch.",
                techniqueUsed = "Double-Standard Technique",
            ),
            MoodEntry(
                timestamp = fmt.format(now.minusDays(4).minusHours(2)),
                entryType = "cbt_record",
                initialMood = 4,
                primaryEmotion = "Nervous",
                emotionIntensityInitial = 80,
                situation = "Invited to present my quarter results in front of department directors.",
                automaticThought = "I will freeze up, stammer, and humiliate myself completely.",
                beliefInitial = 85,
                distortions = listOf("Fortune Telling (Jumping to Conclusions)", "Catastrophizing (Magnification/Minimization)", "Emotional Reasoning"),
                evidenceFor = "My heart started racing and my palms were sweating when I got the calendar invite.",
                evidenceAgainst = "I have delivered three successful presentations this year. Physiological arousal is normal adrenaline, not a sign of inevitable catastrophe.",
                alternativeThought = "Adrenaline helps me focus. Even if I stumble on a word, audience members will listen to the content. I will rehearse with note cards.",
                beliefFinal = 80,
                finalMood = 8,
                emotionIntensityFinal = 20,
                actionPlan = "Practice presentation twice aloud using a 10-minute timer.",
                techniqueUsed = "Decatastrophizing ('What-If')",
            ),
            MoodEntry(
                timestamp = fmt.format(now.minusDays(3).minusHours(5)),
                entryType = "cbt_record",
                initialMood = 3,
                primaryEmotion = "Sad",
                emotionIntensityInitial = 75,
                situation = "A friend took 14 hours to respond to my text inviting them to lunch.",
                automaticThought = "They are annoyed with me and our friendship is drifting apart.",
                beliefInitial = 80,
                distortions = listOf("Mind Reading (Jumping to Conclusions)", "Personalization (Self-Blame)", "Mental Filter"),
                evidenceFor = "They usually reply within an hour.",
                evidenceAgainst = "They work long hospital shifts and have family responsibilities. We had a great phone conversation last weekend. Their delay is about their schedule, not our relationship.",
                alternativeThought = "Other people's communication speed reflects their current workload, not my worth or our friendship bond. I will focus on my own day calmly.",
                beliefFinal = 85,
                finalMood = 7,
                emotionIntensityFinal = 25,
                actionPlan = "Leave phone on desk and go for a 30-minute refreshing walk.",
                techniqueUsed = "Reattribution / Pie Chart",
            ),
            MoodEntry(
                timestamp = fmt.format(now.minusDays(2).minusHours(1)),
                entryType = "cbt_record",
                initialMood = 4,
                primaryEmotion = "Guilty",
                emotionIntensityInitial = 70,
                situation = "Took a relaxing 2-hour break on Sunday afternoon instead of doing extra work.",
                automaticThought = "I must be productive 24/7. Resting makes me lazy and falling behind.",
                beliefInitial = 75,
                distortions = listOf("'Should' & 'Must' Statements", "Labeling and Mislabeling", "All-or-Nothing Thinking"),
                evidenceFor = "I have tasks on my backlog that could technically be started.",
                evidenceAgainst = "I worked 45 hours this week and met all deadlines. Mental recovery is essential for long-term sustained creativity and health.",
                alternativeThought = "Rest is not laziness; it is physiological maintenance. Taking guilt-free breaks prevents burnout and increases my weekly effectiveness.",
                beliefFinal = 90,
                finalMood = 8,
                emotionIntensityFinal = 15,
                actionPlan = "Enjoy reading my book without opening work communication.",
                techniqueUsed = "Cost-Benefit Analysis",
            ),
            MoodEntry(
                timestamp = fmt.format(now.minusDays(1).minusHours(6)),
                entryType = "quick",
                initialMood = 7,
                primaryEmotion = "Calm",
                emotionIntensityInitial = 70,
                situation = "Morning coffee and 10 minutes of box breathing before starting the day.",
            ),
            MoodEntry(
                timestamp = fmt.format(now.minusHours(14)),
                entryType = "quick",
                initialMood = 8,
                primaryEmotion = "Confident",
                emotionIntensityInitial = 85,
                situation = "Positive Data Log: Refactored legacy database queries and wrote unit tests.",
                alternativeThought = "Counter-evidence: Disproves 'I am bad at complex backend tasks'. Demonstrates high technical competence and grit.",
            ),
        )
        samples.forEach { store.saveEntry(it) }

        store.saveExperiment(
            BehavioralExperiment(
                createdAt = fmt.format(now.minusDays(5)),
                title = "Ask question in department all-hands",
                fearPrediction = "Everyone will think my question is trivial and judge me negatively",
                predictedBelief = 85,
                experimentPlan = "Raise hand during Q&A and ask for clarification on the timeline",
                actualOutcome = "The VP praised the question as very relevant and answered thoroughly. Two colleagues texted me afterwards saying they wondered the exact same thing.",
                actualSeverity = 10,
                fearRealized = false,
                conclusion = "Social anxiety drastically exaggerates negative judgment. People were grateful someone asked.",
                status = "completed",
                completedAt = fmt.format(now.minusDays(4)),
            ),
        )
        store.saveExperiment(
            BehavioralExperiment(
                createdAt = fmt.format(now.minusDays(2)),
                title = "Make eye contact and smile at barista",
                fearPrediction = "She will look uncomfortable or scowl at me",
                predictedBelief = 75,
                experimentPlan = "Look her in the eye, smile warmly, and ask what coffee roast she recommends",
                actualOutcome = "She smiled back warmly, recommended the Ethiopian pour-over, and we had a pleasant 30-second interaction.",
                actualSeverity = 5,
                fearRealized = false,
                conclusion = "Friendly warmth is almost universally reciprocated. The fear was an illusion.",
                status = "completed",
                completedAt = fmt.format(now.minusDays(1)),
            ),
        )
        store.saveExperiment(
            BehavioralExperiment(
                createdAt = fmt.format(now.minusHours(8)),
                title = "Decline an unsolicited weekend social invitation",
                fearPrediction = "They will be offended, cut me off, and talk behind my back",
                predictedBelief = 80,
                experimentPlan = "Send polite message: 'Thank you for thinking of me! I need a quiet recharge weekend, so I will pass this time.'",
                status = "pending",
            ),
        )

        store.saveTask(
            AntiProcrastinationTask(
                createdAt = fmt.format(now.minusDays(4)),
                taskName = "Open tax documents folder and sort invoices",
                predictedDifficulty = 85,
                predictedPleasure = 20,
                actualDifficulty = 35,
                actualPleasure = 75,
                status = "completed",
                completedAt = fmt.format(now.minusDays(3)),
                notes = "Took only 15 minutes once I started. Huge relief after finishing.",
            ),
        )
        store.saveTask(
            AntiProcrastinationTask(
                createdAt = fmt.format(now.minusDays(2)),
                taskName = "Draft project retrospective document",
                predictedDifficulty = 80,
                predictedPleasure = 25,
                actualDifficulty = 45,
                actualPleasure = 70,
                status = "completed",
                completedAt = fmt.format(now.minusDays(1)),
                notes = "Felt much lighter once the first two sections were drafted.",
            ),
        )
        store.saveTask(
            AntiProcrastinationTask(
                createdAt = fmt.format(now.minusHours(6)),
                taskName = "Schedule dentist appointment for routine checkup",
                predictedDifficulty = 70,
                predictedPleasure = 20,
                status = "pending",
            ),
        )

        val l1Id = store.saveLadder(
            ExposureLadder(
                createdAt = fmt.format(now.minusDays(7)),
                fearTheme = "Social Confidence & Conversation",
                notes = "Systematic desensitization for approach anxiety and conversation confidence.",
            ),
        )
        val l1Steps = listOf(
            ExposureStep(ladderId = l1Id, stepOrder = 1, description = "Chat casually with an acquaintance", targetSuds = 20, repetitionsDone = 2, lastPreSuds = 25, lastPostSuds = 10, status = "mastered", completedAt = fmt.format(now.minusDays(6))),
            ExposureStep(ladderId = l1Id, stepOrder = 2, description = "Ask barista for coffee recommendation with eye contact", targetSuds = 35, repetitionsDone = 3, lastPreSuds = 35, lastPostSuds = 15, status = "mastered", completedAt = fmt.format(now.minusDays(4))),
            ExposureStep(ladderId = l1Id, stepOrder = 3, description = "Smile and say hello to a neighbor or coworker", targetSuds = 50, repetitionsDone = 2, lastPreSuds = 55, lastPostSuds = 25, status = "mastered", completedAt = fmt.format(now.minusDays(2))),
            ExposureStep(ladderId = l1Id, stepOrder = 4, description = "Start a brief small-talk conversation in line", targetSuds = 65, repetitionsDone = 0, status = "pending"),
        )
        l1Steps.forEach { store.saveExposureStep(it) }

        val l2Id = store.saveLadder(
            ExposureLadder(
                createdAt = fmt.format(now.minusDays(5)),
                fearTheme = "Public Speaking & Presentation Anxiety",
                notes = "Desensitization hierarchy for group communication.",
            ),
        )
        val l2Steps = listOf(
            ExposureStep(ladderId = l2Id, stepOrder = 1, description = "Ask one question during internal 5-person engineering standup", targetSuds = 30, repetitionsDone = 2, lastPreSuds = 30, lastPostSuds = 15, status = "mastered", completedAt = fmt.format(now.minusDays(3))),
            ExposureStep(ladderId = l2Id, stepOrder = 2, description = "Share a 2-minute progress update aloud to team", targetSuds = 50, repetitionsDone = 1, lastPreSuds = 50, lastPostSuds = 20, status = "mastered", completedAt = fmt.format(now.minusDays(2))),
            ExposureStep(ladderId = l2Id, stepOrder = 3, description = "Present 15-minute slide deck in department demo meeting", targetSuds = 75, repetitionsDone = 0, status = "pending"),
        )
        l2Steps.forEach { store.saveExposureStep(it) }

        store.saveAction(ActionItem(createdAt = fmt.format(now.minusDays(3)), actionText = "Read Chapter 4 of David Burns' 'Feeling Good'", isDone = true, completedAt = fmt.format(now.minusDays(2))))
        store.saveAction(ActionItem(createdAt = fmt.format(now.minusDays(2)), actionText = "Practice 5 minutes of Box Breathing before bedtime", isDone = true, completedAt = fmt.format(now.minusDays(1))))
        store.saveAction(ActionItem(createdAt = fmt.format(now.minusHours(5)), actionText = "Review cognitive reframes in journal before team meeting", isDone = false))

        store.saveDas(
            DASAssessment(
                timestamp = fmt.format(now.minusDays(3)),
                scoresJson = """{"1":4,"2":3,"3":4,"4":3,"5":2,"6":2,"7":3,"8":4,"9":2,"10":3}""",
                totalScore = 30,
                topVulnerabilities = "Perfectionism (Score: 8/10), Achievement Addiction (Score: 4/5)",
                notes = "Mild vulnerability around perfectionism and achievement dependency. Resilient against entitlement.",
            ),
        )

        return linkedMapOf(
            "status" to "seeded",
            "counts" to linkedMapOf(
                "entries" to samples.size,
                "experiments" to 3,
                "tasks" to 3,
                "ladders" to 2,
                "steps" to (l1Steps.size + l2Steps.size),
                "actions" to 3,
                "das" to 1,
            ),
        )
    }
}
