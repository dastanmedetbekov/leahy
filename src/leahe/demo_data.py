"""Clinical Demo Dataset Generator for Leahe.

Seeds rich, realistic CBT records, behavioral experiments, procrastination tasks,
exposure ladders with practice repetitions, action items, and DAS assessments.
Strictly ASCII/Unicode text without emojis.
"""

from datetime import datetime, timedelta
import json
from .models import (
    MoodEntry,
    BehavioralExperiment,
    AntiProcrastinationTask,
    ExposureLadder,
    ExposureStep,
    ActionItem,
    DASAssessment,
)
from .database import Database


def seed_clinical_demo_data(db: Database) -> dict:
    """Populate database with comprehensive realistic CBT clinical records."""
    now = datetime.now()

    # 1. CBT Records & Journal Entries
    cbt_samples = [
        MoodEntry(
            timestamp=(now - timedelta(days=6, hours=4)).isoformat(),
            entry_type="cbt_record",
            initial_mood=3,
            primary_emotion="Anxious",
            emotion_intensity_initial=85,
            situation="Received constructive feedback on my project proposal during team review.",
            automatic_thought="I am terrible at my job and everyone now sees I am an imposter.",
            belief_initial=90,
            distortions=["All-or-Nothing Thinking", "Catastrophizing (Magnification/Minimization)", "Mind Reading (Jumping to Conclusions)"],
            evidence_for="The manager pointed out two assumptions that need better market data.",
            evidence_against="The review was professional and friendly. My proposal architecture was praised. Constructive critique is standard engineering practice, not a personal condemnation.",
            alternative_thought="Feedback on assumptions improves the project quality. Missing a detail is human and does not mean I am incompetent. I am a capable professional who is continuously learning.",
            belief_final=85,
            final_mood=7,
            emotion_intensity_final=25,
            action_plan="Update the two data slides with industry reports and thank the manager for the catch.",
            technique_used="Double-Standard Technique",
        ),
        MoodEntry(
            timestamp=(now - timedelta(days=4, hours=2)).isoformat(),
            entry_type="cbt_record",
            initial_mood=4,
            primary_emotion="Nervous",
            emotion_intensity_initial=80,
            situation="Invited to present my quarter results in front of department directors.",
            automatic_thought="I will freeze up, stammer, and humiliate myself completely.",
            belief_initial=85,
            distortions=["Fortune Telling (Jumping to Conclusions)", "Catastrophizing (Magnification/Minimization)", "Emotional Reasoning"],
            evidence_for="My heart started racing and my palms were sweating when I got the calendar invite.",
            evidence_against="I have delivered three successful presentations this year. Physiological arousal is normal adrenaline, not a sign of inevitable catastrophe.",
            alternative_thought="Adrenaline helps me focus. Even if I stumble on a word, audience members will listen to the content. I will rehearse with note cards.",
            belief_final=80,
            final_mood=8,
            emotion_intensity_final=20,
            action_plan="Practice presentation twice aloud using a 10-minute timer.",
            technique_used="Decatastrophizing ('What-If')",
        ),
        MoodEntry(
            timestamp=(now - timedelta(days=3, hours=5)).isoformat(),
            entry_type="cbt_record",
            initial_mood=3,
            primary_emotion="Sad",
            emotion_intensity_initial=75,
            situation="A friend took 14 hours to respond to my text inviting them to lunch.",
            automatic_thought="They are annoyed with me and our friendship is drifting apart.",
            belief_initial=80,
            distortions=["Mind Reading (Jumping to Conclusions)", "Personalization and Blame", "Mental Filter"],
            evidence_for="They usually reply within an hour.",
            evidence_against="They work long hospital shifts and have family responsibilities. We had a great phone conversation last weekend. Their delay is about their schedule, not our relationship.",
            alternative_thought="Other people's communication speed reflects their current workload, not my worth or our friendship bond. I will focus on my own day calmly.",
            belief_final=85,
            final_mood=7,
            emotion_intensity_final=25,
            action_plan="Leave phone on desk and go for a 30-minute refreshing walk.",
            technique_used="Reattribution / Pie Chart",
        ),
        MoodEntry(
            timestamp=(now - timedelta(days=2, hours=1)).isoformat(),
            entry_type="cbt_record",
            initial_mood=4,
            primary_emotion="Guilty",
            emotion_intensity_initial=70,
            situation="Took a relaxing 2-hour break on Sunday afternoon instead of doing extra work.",
            automatic_thought="I must be productive 24/7. Resting makes me lazy and falling behind.",
            belief_initial=75,
            distortions=["'Should' & 'Must' Statements", "Labeling and Mislabeling", "All-or-Nothing Thinking"],
            evidence_for="I have tasks on my backlog that could technically be started.",
            evidence_against="I worked 45 hours this week and met all deadlines. Mental recovery is essential for long-term sustained creativity and health.",
            alternative_thought="Rest is not laziness; it is physiological maintenance. Taking guilt-free breaks prevents burnout and increases my weekly effectiveness.",
            belief_final=90,
            final_mood=8,
            emotion_intensity_final=15,
            action_plan="Enjoy reading my book without opening work communication.",
            technique_used="Cost-Benefit Analysis",
        ),
        MoodEntry(
            timestamp=(now - timedelta(days=1, hours=6)).isoformat(),
            entry_type="quick",
            initial_mood=7,
            primary_emotion="Calm",
            emotion_intensity_initial=70,
            situation="Morning coffee and 10 minutes of box breathing before starting the day.",
        ),
        MoodEntry(
            timestamp=(now - timedelta(hours=14)).isoformat(),
            entry_type="quick",
            initial_mood=8,
            primary_emotion="Accomplished",
            emotion_intensity_initial=85,
            situation="Positive Data Log: Refactored legacy database queries and wrote unit tests.",
            alternative_thought="Counter-evidence: Disproves 'I am bad at complex backend tasks'. Demonstrates high technical competence and grit.",
        ),
    ]

    entries_created = 0
    for e in cbt_samples:
        db.save_entry(e)
        entries_created += 1

    # 2. Behavioral Experiments
    exp1 = BehavioralExperiment(
        created_at=(now - timedelta(days=5)).isoformat(),
        title="Ask question in department all-hands",
        fear_prediction="Everyone will think my question is trivial and judge me negatively",
        predicted_belief=85,
        experiment_plan="Raise hand during Q&A and ask for clarification on the timeline",
        actual_outcome="The VP praised the question as very relevant and answered thoroughly. Two colleagues texted me afterwards saying they wondered the exact same thing.",
        actual_severity=10,
        fear_realized=False,
        conclusion="Social anxiety drastically exaggerates negative judgment. People were grateful someone asked.",
        status="completed",
        completed_at=(now - timedelta(days=4)).isoformat(),
    )
    db.save_experiment(exp1)

    exp2 = BehavioralExperiment(
        created_at=(now - timedelta(days=2)).isoformat(),
        title="Make eye contact and smile at barista",
        fear_prediction="She will look uncomfortable or scowl at me",
        predicted_belief=75,
        experiment_plan="Look her in the eye, smile warmly, and ask what coffee roast she recommends",
        actual_outcome="She smiled back warmly, recommended the Ethiopian pour-over, and we had a pleasant 30-second interaction.",
        actual_severity=5,
        fear_realized=False,
        conclusion="Friendly warmth is almost universally reciprocated. The fear was an illusion.",
        status="completed",
        completed_at=(now - timedelta(days=1)).isoformat(),
    )
    db.save_experiment(exp2)

    exp3 = BehavioralExperiment(
        created_at=(now - timedelta(hours=8)).isoformat(),
        title="Decline an unsolicited weekend social invitation",
        fear_prediction="They will be offended, cut me off, and talk behind my back",
        predicted_belief=80,
        experiment_plan="Send polite message: 'Thank you for thinking of me! I need a quiet recharge weekend, so I will pass this time.'",
        status="pending",
    )
    db.save_experiment(exp3)

    # 3. Anti-Procrastination Tasks
    t1 = AntiProcrastinationTask(
        created_at=(now - timedelta(days=4)).isoformat(),
        task_name="Open tax documents folder and sort invoices",
        predicted_difficulty=85,
        predicted_pleasure=20,
        actual_difficulty=35,
        actual_pleasure=75,
        status="completed",
        completed_at=(now - timedelta(days=3)).isoformat(),
        notes="Took only 15 minutes once I started. Huge relief after finishing.",
    )
    db.save_task(t1)

    t2 = AntiProcrastinationTask(
        created_at=(now - timedelta(days=2)).isoformat(),
        task_name="Draft project retrospective document",
        predicted_difficulty=80,
        predicted_pleasure=25,
        actual_difficulty=45,
        actual_pleasure=70,
        status="completed",
        completed_at=(now - timedelta(days=1)).isoformat(),
        notes="Felt much lighter once the first two sections were drafted.",
    )
    db.save_task(t2)

    t3 = AntiProcrastinationTask(
        created_at=(now - timedelta(hours=6)).isoformat(),
        task_name="Schedule dentist appointment for routine checkup",
        predicted_difficulty=70,
        predicted_pleasure=20,
        status="pending",
    )
    db.save_task(t3)

    # 4. Exposure Ladders & Practice
    ladder1 = ExposureLadder(
        created_at=(now - timedelta(days=7)).isoformat(),
        fear_theme="Approaching attractive women & social dating anxiety",
        notes="Systematic desensitization for approach anxiety and conversation confidence.",
    )
    ladder1_id = db.save_ladder(ladder1)

    ladder1_steps = [
        ExposureStep(ladder_id=ladder1_id, step_order=1, description="Chat casually with a female acquaintance / friend", target_suds=20, repetitions_done=2, last_pre_suds=25, last_post_suds=10, status="mastered", completed_at=(now - timedelta(days=6)).isoformat()),
        ExposureStep(ladder_id=ladder1_id, step_order=2, description="Ask female barista for coffee recommendation with eye contact", target_suds=35, repetitions_done=3, last_pre_suds=35, last_post_suds=15, status="mastered", completed_at=(now - timedelta(days=4)).isoformat()),
        ExposureStep(ladder_id=ladder1_id, step_order=3, description="Look an attractive girl in the eyes on street, smile and say hello", target_suds=50, repetitions_done=2, last_pre_suds=55, last_post_suds=25, status="mastered", completed_at=(now - timedelta(days=2)).isoformat()),
        ExposureStep(ladder_id=ladder1_id, step_order=4, description="Ask a woman on street for cafe directions and follow up with a brief comment", target_suds=65, repetitions_done=1, last_pre_suds=65, last_post_suds=30, status="mastered", completed_at=(now - timedelta(days=1)).isoformat()),
        ExposureStep(ladder_id=ladder1_id, step_order=5, description="Give a sincere compliment on her jacket/style and walk away", target_suds=80, repetitions_done=0, status="pending"),
        ExposureStep(ladder_id=ladder1_id, step_order=6, description="Directly introduce myself, express genuine interest, and ask for number", target_suds=95, repetitions_done=0, status="pending"),
    ]
    for s in ladder1_steps:
        db.save_exposure_step(s)

    ladder2 = ExposureLadder(
        created_at=(now - timedelta(days=5)).isoformat(),
        fear_theme="Public Speaking & Presentation Anxiety",
        notes="Desensitization hierarchy for group communication.",
    )
    ladder2_id = db.save_ladder(ladder2)

    ladder2_steps = [
        ExposureStep(ladder_id=ladder2_id, step_order=1, description="Ask one question during internal 5-person engineering standup", target_suds=30, repetitions_done=2, last_pre_suds=30, last_post_suds=15, status="mastered", completed_at=(now - timedelta(days=3)).isoformat()),
        ExposureStep(ladder_id=ladder2_id, step_order=2, description="Share a 2-minute progress update aloud to team", target_suds=50, repetitions_done=1, last_pre_suds=50, last_post_suds=20, status="mastered", completed_at=(now - timedelta(days=2)).isoformat()),
        ExposureStep(ladder_id=ladder2_id, step_order=3, description="Present 15-minute slide deck in department demo meeting", target_suds=75, repetitions_done=0, status="pending"),
        ExposureStep(ladder_id=ladder2_id, step_order=4, description="Deliver keynote presentation at regional conference", target_suds=95, repetitions_done=0, status="pending"),
    ]
    for s in ladder2_steps:
        db.save_exposure_step(s)

    # 5. Action Items
    actions = [
        ActionItem(created_at=(now - timedelta(days=3)).isoformat(), action_text="Read Chapter 4 of David Burns' 'Feeling Good'", is_done=True, completed_at=(now - timedelta(days=2)).isoformat()),
        ActionItem(created_at=(now - timedelta(days=2)).isoformat(), action_text="Practice 5 minutes of Box Breathing before bedtime", is_done=True, completed_at=(now - timedelta(days=1)).isoformat()),
        ActionItem(created_at=(now - timedelta(hours=10)).isoformat(), action_text="Execute Exposure Step: Give a style compliment to a girl", is_done=False),
        ActionItem(created_at=(now - timedelta(hours=5)).isoformat(), action_text="Review cognitive reframes in journal before team meeting", is_done=False),
    ]
    for a in actions:
        db.save_action(a)

    # 6. DAS Assessment
    das = DASAssessment(
        timestamp=(now - timedelta(days=3)).isoformat(),
        scores_json=json.dumps({1: 4, 2: 3, 3: 4, 4: 3, 5: 2, 6: 2, 7: 3, 8: 4, 9: 2, 10: 3}),
        total_score=30,
        top_vulnerabilities="Perfectionism (Score: 8/10), Achievement Addiction (Score: 4/5)",
        notes="Mild vulnerability around perfectionism and achievement dependency. Resilient against entitlement.",
    )
    db.save_das(das)

    return {
        "status": "seeded",
        "entries": len(cbt_samples),
        "experiments": 3,
        "tasks": 3,
        "ladders": 2,
        "steps": len(ladder1_steps) + len(ladder2_steps),
        "actions": len(actions),
        "das": 1,
    }


def clear_all_clinical_data(db: Database) -> dict:
    """Clear all records from database for fresh clinical reset."""
    with db._get_connection() as conn:
        conn.execute("DELETE FROM entries")
        conn.execute("DELETE FROM actions")
        conn.execute("DELETE FROM anti_procrastination_tasks")
        conn.execute("DELETE FROM behavioral_experiments")
        conn.execute("DELETE FROM exposure_steps")
        conn.execute("DELETE FROM exposure_ladders")
        conn.execute("DELETE FROM das_assessments")
        conn.commit()
    return {"status": "cleared"}
