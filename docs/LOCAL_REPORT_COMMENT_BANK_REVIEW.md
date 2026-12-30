# Local report-comment wording — owner review required

**Status: APPROVED — IMPLEMENTED BEHIND AN OFF-BY-DEFAULT SWITCH**

This file records the approved wording. The application implementation is in the React local comment-bank utility and the Development Assessment screen. The switch remains off by default and resets to off when the screen is reopened. Comment generation is local; no student data is sent to an external service.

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
3. {name} has had an excellent term, with very good subject results.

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
2. {name}'s results this term are below what is expected. Extra practice and support will help.
3. {name} is finding some work difficult. Extra practice and class support will help.

### Attendance — Good
1. Attendance has been very good this term.
2. {name} has attended school regularly this term.
3. Regular attendance this term is much appreciated.

### Attendance — Some concerns
1. {name} missed some school days this term. More regular attendance will help.
2. Attendance was not fully regular this term. Please help {name} attend daily.
3. Some absences this term may have affected learning. Regular attendance will help.

### Attendance — Needs attention
1. {name} was absent often this term. Regular attendance is needed for better progress.
2. Frequent absences this term are a concern. Please make sure {name} attends school every day.
3. Poor attendance this term may have held back progress. Regular attendance is needed.

### Behaviour and skills — Positive
1. {name} shows positive behaviour and good skills in class.
2. {name}'s behaviour and class skills are very good. Well done.
3. Good conduct and skills this term. {name} should continue the good work.

### Behaviour and skills — Developing
1. {name}'s behaviour and skills are developing well. Keep encouraging {name}.
2. {name} is making progress in behaviour and skills. Encouragement will help.
3. Behaviour and skills are improving. Class support will continue.

### Behaviour and skills — Needs support
1. More support with behaviour and skills will help {name} at home and in class.
2. {name} needs guidance to improve class habits and skills.
3. Encouragement and guidance will help {name} develop behaviour and skills.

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
2. Fair results this term. {name} should revise and ask teachers for help.
3. {name}'s performance is average across the assessed subjects. Consistent effort will bring improvement.

### Academic — Needs improvement
1. {name}'s results need improvement. Regular study and subject-teacher support are advised.
2. {name} needs more effort next term. Please seek help from subject teachers.
3. {name}'s performance is below what is expected. Steady effort is needed.

### SSS-only academic closing sentence
- Excellent: Keep this standard for the external examinations.
- Good: Keep this standard for the external examinations.
- Fair: Serious preparation is needed before the external examinations.
- Needs improvement: Urgent and focused preparation is needed before the external examinations.

### Attendance — Good
1. Attendance has been very good this term.
2. {name} has attended school regularly this term.
3. Attendance has been commendable throughout the school term.

### Attendance — Some concerns
1. {name} missed some school days this term. Better attendance will help.
2. Attendance has been irregular at times. Please ensure regular attendance.
3. Some absences this term may have affected learning. Regular attendance is advised.

### Attendance — Needs attention
1. {name} missed too many school days. Daily attendance is essential for progress.
2. Frequent absences this term are a serious concern. Daily attendance is required.
3. Poor attendance may limit progress. Please ensure {name} attends daily.

### Behaviour and skills — Positive
1. {name} shows positive behaviour and good skills.
2. {name}'s conduct and practical skills are very good this term.
3. Good conduct and skills this term. {name} should maintain this standard.

### Behaviour and skills — Developing
1. {name}'s behaviour and skills are developing well, with room to grow.
2. {name} is making progress in behaviour and skills. Encouragement will help.
3. Behaviour and skills are improving. {name} should continue working consistently.

### Behaviour and skills — Needs support
1. More guidance with behaviour and skills will help {name} in class.
2. {name} needs guidance with conduct and practical skills.
3. Extra encouragement and guidance will help {name} improve behaviour and skills.

## Required validation before activation

- Test every academic × attendance × behaviour category combination for both tone groups, and every available 1/2/3 wording choice for each part.
- Test the SSS closing sentence for each academic category.
- Verify that the attendance sentence always matches the attendance category and behaviour sentence always matches the trait category.
- Verify that the academic sentence always matches the actual school grading-band category.
- Verify all assembled full comments contain 25–45 words. Missing-data comments omit unavailable parts without filler; the no-marks state returns no suggestion and displays a friendly message.
- Good attendance and Good behaviour wording must fail tests if any sentence contains any of these case-insensitive terms: `absent`, `missed`, `irregular`, `poor`, `concern`, `improve`.
- Verify local-only name substitution, with no network request or external model call.
- Keep the feature switch off by default. The owner can enable it for a test session; teachers must review/edit each suggestion before saving.

## Wording notes

A small number of expressions were adjusted only to satisfy the no-pronouns and 25–45-word requirements:
- “Keep it up!” → “Continue the good work!” or “should maintain this standard.”
- “We will keep supporting {name}.” → “Class support will continue.”
- “below what we expect” → “below what is expected.”
- “keep working at it” → “continue working consistently.”
- The longest combinations were shortened while retaining the reviewer’s intended meaning and category.

A full combination-length check covered 972 wording combinations for each tone group: Nursery/Primary 27–45 words; JSS 25–38 words; SSS 32–45 words including the academic closing sentence. The Good attendance and Positive behaviour sentence lists were also checked against the six prohibited negative terms.

The approved wording in this file is implemented in `react-app/src/utils/localReportCommentBank.js`. The feature remains opt-in and off by default.
