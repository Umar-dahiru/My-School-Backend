# Local report-comment wording — owner review required

**Status: REVIEW ONLY — NOT IMPLEMENTED OR ENABLED**

This file stores the reviewer wording for approval. It is not imported by the application, exposed in teacher screens, or used to generate comments. No student data leaves Nextech SMS.

## Generation rules

Every complete comment is assembled from:
1. One academic sentence, classified from the student's average against the school's existing grading bands.
2. One attendance sentence when attendance data is available.
3. One behaviour-and-skills sentence when trait ratings are available.
4. For SSS only, one closing examination-preparation sentence selected by academic category.

Insert the student's first name into `{name}` locally. Do not use he/she or other personal pronouns.

### Central thresholds

- Academic categories use each school's existing grading bands. Default mapping: highest configured band = Excellent; second-highest = Good; middle band(s) = Fair; lowest = Needs improvement. Keep the mapping in one editable configuration object.
- Attendance: Good = 90% or more; Some concerns = 75% to below 90%; Needs attention = below 75%.
- Behaviour: Positive = average trait rating 4.0–5.0; Developing = 3.0 to below 4.0; Needs support = 1.0 to below 3.0.
- Use unrounded source values for classification.
- Missing marks: no suggestions; show a friendly message.
- Missing attendance or trait ratings: omit only the unavailable part.

## Nursery and Primary

### Academic — Excellent
1. {name} has achieved excellent results across the subjects this term. Continue the good work!
2. Excellent work this term. {name} should be proud of these results.
3. {name} has had an excellent term, with very good results in the subjects assessed.

### Academic — Good
1. {name} has done well this term, with good results across the subjects.
2. A good term for {name}, with steady progress in the subjects assessed.
3. Good results this term. With continued effort, {name} can aim even higher.

### Academic — Fair
1. {name} has made fair progress this term and can do better with more practice.
2. {name}'s results this term are fair. Regular revision at home will help.
3. {name} is making some progress. More practice will lift the results.

### Academic — Needs improvement
1. {name} needs more support to improve in many subjects. Please help with regular practice at home.
2. {name}'s results this term are below the school's expected standard. Extra practice and support will help.
3. {name} is finding the work difficult at present. Extra practice at home and support in class will help.

### Attendance — Good
1. Attendance has been very good this term.
2. {name} has attended school regularly this term.
3. Regular attendance this term is much appreciated.

### Attendance — Some concerns
1. {name} missed some school days this term. More regular attendance will help.
2. Attendance has not been fully regular this term. Please help {name} attend every school day.
3. Some absences this term may have affected learning. Regular attendance will help.

### Attendance — Needs attention
1. {name} was absent often this term. Regular attendance is needed for better progress.
2. Frequent absences this term are a concern. Please make sure {name} attends school every day.
3. Poor attendance this term may have held back progress. Regular attendance is needed.

### Behaviour and skills — Positive
1. {name} shows positive behaviour and good skills in class.
2. {name}'s behaviour and class skills are very good. Well done.
3. Good conduct and skills this term. {name} should keep it up.

### Behaviour and skills — Developing
1. {name}'s behaviour and skills are developing well. Keep encouraging {name}.
2. {name} is making progress in behaviour and skills. Encouragement will help.
3. Behaviour and skills are improving. Class support will continue.

### Behaviour and skills — Needs support
1. {name} needs more support with behaviour and skills. Encouragement at home and in school will help.
2. {name} needs guidance to improve class habits and skills.
3. Extra encouragement and guidance will help {name} improve behaviour and skills.

## JSS and SSS

### Academic — Excellent
1. {name} has achieved excellent results across the subjects this term. Keep up the hard work.
2. An excellent term. {name} has performed very well in the subjects assessed.
3. Excellent performance this term. {name} should aim to keep this standard.

### Academic — Good
1. {name} has performed well this term, with good results across the subjects.
2. A good term. {name} can do even better with steady effort.
3. Good results this term. With more focus, {name} can reach the top band.

### Academic — Fair
1. {name} has made fair progress this term. More private study will improve the results.
2. Fair results this term. {name} should revise regularly and ask teachers for help where needed.
3. {name}'s performance is average. Consistent effort will bring improvement.

### Academic — Needs improvement
1. {name}'s results this term need improvement. Regular study and extra help from subject teachers are strongly advised.
2. {name} must work harder next term. Please seek extra help from subject teachers.
3. {name}'s performance is below the school's expected standard. Steady and serious effort is needed to improve.

### SSS-only academic closing sentence
- Excellent: Keep this standard for the external examinations.
- Good: Keep this standard for the external examinations.
- Fair: Serious preparation is needed before the external examinations.
- Needs improvement: Urgent and focused preparation is needed before the external examinations.

### Attendance — Good
1. Attendance has been very good this term.
2. {name} has attended school regularly this term.
3. Attendance has been commendable this term.

### Attendance — Some concerns
1. {name} missed some school days this term. Better attendance will help.
2. Attendance has been irregular at times. Please ensure regular attendance.
3. Some absences this term may have affected learning. Regular attendance is advised.

### Attendance — Needs attention
1. {name} was absent too often this term. Regular attendance is essential for progress.
2. Frequent absences this term are a serious concern. Daily attendance is required.
3. Poor attendance may be limiting progress. Please ensure {name} attends every school day.

### Behaviour and skills — Positive
1. {name} shows positive behaviour and good skills.
2. {name}'s conduct and practical skills are very good this term.
3. Good conduct and skills this term. {name} should keep it up.

### Behaviour and skills — Developing
1. {name}'s behaviour and skills are developing well, with room to grow.
2. {name} is making progress in behaviour and skills. Encouragement will help.
3. Behaviour and skills are improving. {name} should keep working consistently.

### Behaviour and skills — Needs support
1. {name} needs more support with behaviour and skills. Guidance at home and in school will help.
2. {name} needs guidance to improve conduct and practical skills.
3. Extra encouragement and guidance will help {name} improve behaviour and skills.

## Required validation before activation

- Test every academic × attendance × behaviour category combination for both tone groups, and every available 1/2/3 wording choice for each part.
- Test the SSS closing sentence for each academic category.
- Verify that the attendance sentence always matches the attendance category and behaviour sentence always matches the trait category.
- Verify that the academic sentence always matches the actual school grading-band category.
- Verify all assembled full comments contain 25–45 words. Missing-data comments omit unavailable parts without filler; the no-marks state returns no suggestion and displays a friendly message.
- Good attendance and Good behaviour wording must fail tests if any sentence contains any of these case-insensitive terms: `absent`, `missed`, `irregular`, `poor`, `concern`, `improve`.
- Verify local-only name substitution, with no network request or external model call.
- Keep the feature disabled until the owner approves the final wording and all tests pass.

## Wording notes

Two expressions in the supplied wording were adjusted only to honour the no-pronouns requirement:
- Nursery/Primary Academic Excellent item 1: “Keep it up!” → “Continue the good work!”
- Nursery/Primary Behaviour and skills Developing item 3: “We will keep supporting {name}.” → “Class support will continue.”

No wording in this file is active application content.
