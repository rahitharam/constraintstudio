# Constraint Studio – Generic Prompt Template Setup

Constraint Studio uses a **single Einstein Prompt Template** (Flex) for multiple features: generating CML from natural language, suggestion phrases, quick-template hints, and constraint descriptions. You use the **same three inputs** (Instruction, Context, Keyword). The **Context** JSON can include an optional `"task"` field to switch behavior—no new inputs required.

## Prerequisites

- Einstein and Prompt Builder enabled in the org.
- Users have permission to run the prompt (e.g. “Use Einstein Prompt Template”).

---

## Step 1: Create the prompt template

1. In Salesforce, go to **Setup** → **Prompt Builder** (or **Prompt Templates**).
2. Click **New** → choose **Flex**.
3. Set:
   - **Label**: e.g. `CML From Natural Language` (display only).
   - **Developer Name (API Name)**: **`CML_From_Natural_Language`** (must match exactly—Apex uses this).
   - **Visibility**: Global (or as needed).

---

## Step 2: Add inputs (unchanged)

Keep **three** text inputs—no new inputs:

| API Name    | Label      | Type   | Required |
|-------------|------------|--------|----------|
| Instruction | Instruction| String | Yes      |
| Context     | Context    | String | No       |
| Keyword     | Keyword    | String | No       |

- **Instruction**: For CML generation = user’s natural language; for constraint description = the CML code to describe; can be empty for suggestion_phrase / quick_template.
- **Context**: JSON. Contains product data (attributes, bundleNodes, bundleStructure). It may also include an optional top-level **`"task"`** field to choose behavior (see below). If `task` is missing, behavior defaults to **generate_cml**.
- **Keyword**: Target CML keyword (e.g. `constraint`, `require`, `message`). Used for generate_cml, suggestion_phrase, quick_template.

Reference them in the prompt as: `{!$Input:Instruction}`, `{!$Input:Context}`, `{!$Input:Keyword}`.

---

## Step 3: How the app calls the prompt

The app sends the same three inputs for every feature. The Apex service (`CMLLlmService`) builds the complete, self-contained `Instruction` for each use case before invoking the prompt — the prompt itself is a generic pass-through.

| Feature | Instruction built by Apex | Context | Keyword |
|---|---|---|---|
| Generate CML | CML syntax rules + user's natural language description | product JSON | target keyword |
| Suggestion phrase | Full suggestion hint instruction (per-keyword, built in JS then passed through) | product JSON | target keyword |
| Quick template | Quick template instruction | product JSON | target keyword |
| Constraint description | Description/label format rules + the CML statement | `{}` | *(empty)* |

Example Context (all features use the same structure — no `task` field needed):

```json
{“keyword”:”require”,”attributes”:[...],”bundleNodes”:[...],”bundleStructure”:”...”,”availableContext”:”Available context (use only these names): Attributes: Color (Red, Blue), Quantity. Components: Laptop (laptopgroup.laptop[Laptop]), Mouse (accessoriesgroup.mouse[Mouse]). Variables: TotalPrice.”}
```

---

## Step 4: Set the prompt content

Paste the content below into the prompt body. The prompt is a generic pass-through — all task-specific instructions are built by the Apex service and passed via `{!$Input:Instruction}`.

```
You are a CML (Constraint Modeling Language) expert for Salesforce Revenue Cloud. Output only what is asked: no markdown, no code fences, no extra explanation.

Context: {!$Input:Context}
Keyword: {!$Input:Keyword}
Instruction: {!$Input:Instruction}
```

---

## Step 5: Model and activation

1. Choose a **primary model** (e.g. Default Open AI GPT-4 Omni Mini).
2. Save and **Activate** (Publish) the template.

---

## Step 6: Usage in the app

- **Generate CML**: Apex prepends the CML syntax rules to the user's natural language text and sends that as Instruction. Context = product JSON. Keyword = section keyword.
- **Suggestion phrase**: Apex passes the per-keyword hint instruction (built in the LWC JS) directly as Instruction. Context = product JSON. Keyword = section keyword.
- **Quick template**: Apex builds a "output a starter template" instruction and sends it as Instruction. Context = product JSON. Keyword = section keyword.
- **Constraint description**: Apex builds a "output label + description" instruction with the CML appended, sends as Instruction. Context = `{}`.

Inputs stay **Instruction**, **Context**, **Keyword**. To change how any feature behaves, update `CMLLlmService.cls` — not the prompt template.

---

## Troubleshooting

- **Template not found**: In Setup → Prompt Builder, check **Developer Name** is exactly `CML_From_Natural_Language`.
- **Wrong or poor CML/label output**: Re-paste the full prompt content from **Step 4** (all sections from "You are a CML expert" through "constraint_description"). Ensure the model receives clear Context (attributes, bundleNodes, bundleStructure) so it can map user words to valid names.
- **Label not set on generate**: The app first calls the prompt with `task=constraint_description` to get a label; if that fails or is empty, it uses the user’s instruction text (trimmed, max 80 chars) as the label so a label is always set when CML is generated.
- **Suggested phrase too short**: The app shows the suggestion in full (no truncation). Ensure the `suggestion_phrase` task returns **one full sentence** so users get full context. Re-paste the prompt from Step 4 if needed.
- **Permission**: Assign "Use Einstein Prompt Template" to the user/profile.

For CML syntax details, see [CML_GRAMMAR_REFERENCE.md](CML_GRAMMAR_REFERENCE.md).
