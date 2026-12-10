# AI Use Acknowledgment

[FP2]
The idea and the design decisions in this project are my own. I came up with PlzReadPaper as a citation graph for organizing my own literature review, and I planned the features and the user flow from adding papers and reading PDFs to writing notes and linking ideas. I designed the data structure and the Firestore database, including users, papers, annotations, links, and frames. I also made the core design choices: separating automatic citations from my own interpretive links, routing every link through an annotation, allowing manual citations, using a six-axis card (Novelty, Significance, Gap, Approach, Results, Data), keeping references as a list instead of graph nodes, adding frames, letting links be one-way, two-way, or undirected, and setting the visual rules for nodes and edges.

I used Claude (Claude Code) as a coding partner throughout the project. Claude wrote much of the React, TypeScript, and Firebase code from my specifications, and I tested each feature in the app and asked for changes when it didn't behave the way I intended. Claude also helped me debug problems. For example, when Semantic Scholar rate-limited my requests and returned no references for some ACM and IEEE papers, Claude added Crossref as a fallback, and I kept it after testing it in the app. I used Claude to discuss and review my data model, to update the ERD I had made in Figma, and to draw the system architecture and component diagrams. Claude also helped draft this write-up and the presentation script, including the English and Korean versions. I restructured the script myself and edited the final wording.

Inside the app, PlzReadPaper uses Gemini through Firebase AI Logic to draft six-axis cards from a paper's PDF. The prompt tells Gemini to use only what is in the paper and to say so when something is missing. The user reviews and edits every draft before saving it. I reviewed and edited all of the content in this document, and I take responsibility for the final design and the code.

[FP3]

Between FP2 and FP3, I changed the pet chat myself from rule-based replies to a Gemini agent (`petAgent.ts`). In FP3 I worked on making the research pet aware of what I am reading. The goal and each interaction idea came from me: the pet should know which paper is open, react when I open a PDF, answer questions about the PDF's actual content, and let me turn its greeting into a new chat about that paper. I again used Claude (Claude Code) as a coding partner. Below is what I wrote myself and what I asked Claude to do.
\*The AI chat log from the FP3 session is in chat_log.md. Claude Code doesn’t provide a URL export.

What I wrote myself:

- Passing the current screen to the pet. I wrote the code that sends a `focus` prop (the open PDF and the selected graph node) from `App.tsx` to `PetWidget`, and I planned how it should flow through `pet.ts` to `petAgent.ts`. I also wrote the prompt lines that tell the pet that "this paper" means the open one.
- Answering from the PDF itself. I wrote the `askPdf` function in `ai.ts`, which sends the PDF to Gemini with a question, along with its daily limit (20 per day) and its cache for recent PDFs. I also wrote the `ask_pdf` tool for the pet agent, including its limit of two PDF reads per turn, its step label, and the prompt rule that the pet should check my own card and memos first and say when an answer comes from the PDF.

What I asked Claude to do:

- Connect my `focus` code across the four files. Claude followed my plan with two small changes: it defined its own `PetFocus` type so the library code does not import from a UI component, and it also handled the case where a memo (annotation) is selected.
- Add the pet's reaction when I open a PDF. Claude wrote the speech bubble ("You're reading …!"), which changes depending on whether the paper is unread, being read, or already read, and a "Summarize" button.
- Check my PDF question code and fix errors. The tool was declared to the model but never called, so the pet could not use it. Claude fixed that, updated the prompt so the pet uses `ask_pdf` for the paper's content, and raised the output limit so answers would not be cut off.
- Support larger PDFs. Claude pointed out that sending a PDF as base64 makes it about 33% larger, so PDFs near 18 MB could exceed Gemini's request size limit. At my request, Claude changed both the six-axis draft and PDF questions to pass the file's Cloud Storage path instead. This raised the limit to 50 MB, and small PDFs fall back to the old method if the path fails.
- Start a new chat from the bubble. At my request, Claude made clicking the bubble open a new chat named after the paper, with the pet's greeting as its first message. The "Summarize" button does the same and then asks for a summary.
- Draft this AI use section from the chat log.
- Draft the paragraph about scope changes since FP2. Claude compared my FP2 write-up with the current code to list what changed, and I reviewed and edited the paragraph, including the reasons for each change.

Claude ran type checks after each change (and builds for the later ones), but it could not test the features in the app because it could not sign in. I tested them in the app myself.

Inside the app, the pet now uses Gemini (Firebase AI Logic) to answer questions about an uploaded PDF. The prompt tells Gemini to answer only from the paper, to cite a section or page when it can, and to say "Not stated in the paper" when the paper does not cover the question. I reviewed all the code in this section, and I take responsibility for the final design and the code.
