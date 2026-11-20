# Researcher workflows and focused improvements

Research reviewed 2026-11-09/10. These are recurring workflows and design implications, not a claim to have measured global software preferences.

## Evidence

- Nature's current figure guide requires editable, legible text, embedded fonts, a compact panel layout, and accessible colors. It specifies 89/183 mm widths and a 170 mm maximum height. Journal-specific rules can differ; Nature Neuroscience's author page currently limits panels to 180 mm width. [Nature figure guide](https://research-figure-guide.nature.com/figures/building-and-exporting-figure-panels/), [Nature Neuroscience formatting](https://www.nature.com/neuro/submission-guidelines/aip-and-formatting).
- Rougier, Droettboom, and Bourne emphasize choosing the medium, tuning plotting defaults, reducing distractions, and communicating the scientific message. [Ten Simple Rules for Better Figures](https://journals.plos.org/ploscompbiol/article?id=10.1371/journal.pcbi.1003833).
- FigureFirst separates layout/annotations from regenerated plots so an analysis can be rerun without discarding figure assembly work. This is an example of a reproducible assembly workflow, not code incorporated into Gourgen. [FigureFirst's own documentation](https://github.com/FlyRanch/figurefirst/blob/master/docs/basic_usage.rst).
- Erren and Bourne emphasize clear reading order, whitespace, purpose, and concise poster content. [Ten Simple Rules for a Good Poster Presentation](https://pmc.ncbi.nlm.nih.gov/articles/PMC1876493/).

## Workflow model

1. Export plots from the analysis tool as vectors, with microscopy/rendered images kept at appropriate resolution.
2. Assemble panels at their intended final physical size.
3. Standardize fonts, labels, stroke weights, and colors across independently generated panels.
4. Add panel letters, arrows, scale bars, and concise annotations without flattening them into image pixels.
5. Revise the underlying analyses; replace figures without repeating the entire layout process.
6. Check legibility and export an editable vector document for journals, or a print-ready poster plus a portable project copy.

This model is inferred from the sources and the supplied posters. It should be validated by using the app on real research tasks; no usability study has been performed.

## Frustrations translated into product behavior

| Frustration | Gourgen behavior to prioritize |
| --- | --- |
| Small labels or wrong line widths after reducing a figure | Display physical units and final-size typography; make scaling text/strokes an explicit choice |
| Hundreds of plot elements are difficult to select | Combined property matching, object/text search, group isolation, and clear selection feedback |
| Fonts differ or symbols disappear after PDF import | Subset merging, Unicode recovery, missing-glyph checks, and reliable font replacement |
| One changed plot forces repeated layout work | Replace a placed figure while preserving its position and size; keep annotations separate |
| Repeated panel lettering and alignment | Panel labels and a simple grid/spacing command using editable text |
| Export looks correct on screen but fails production | A separate editable-text PDF export, journal-size presets, and actionable preflight |
| Color selection is hidden or inconsistent | Always-visible swatches, document palette, accessible palette, and poster eyedropper |
| Routine work feels risky | Familiar Mac shortcuts, incremental undo, atomic recovery, and explicit project saves |

## Implementation priority for this run

1. A stable native Mac app, including native file controls and shortcuts; test the actual bundle.
2. Journal export preserving text rather than converting it to outlines. Keep outlined PDF as an explicitly named printing option.
3. Journal/figure presets and targeted preflight, with sources and no guarantee of submission acceptance.
4. Simple panel layout and labels, figure replacement, and style-preserving resize.
5. More usable object selection and text formatting based on test failures, not a broad catalog of rarely used effects.

Keep the interface a professional editor. Avoid landing-page copy, decorative templates, account flows, AI generation, or automatic scientific-content edits.
