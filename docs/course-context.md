# Course context for the building agent

Summary notes, written for this repo, of the parts of the course that the game teaches. They're paraphrased from the teacher's unit specification, the course textbook and the teacher's own lesson materials, which live in the teacher's Claude Project and aren't copied here. Ask the teacher if you need more detail.

## The exam (Unit 2, Part B)

- Students sit a supervised Microsoft Access task. Part B lasts 2 hours and is worth 26 marks: Activity 6 interface and functionality (14), Activity 7 testing (6), Activity 8 evaluation (6).
- The database is provided. Students build forms, plus any queries the forms need. They don't change table design.
- **Form A** is an input form that adds a new record. It's bound to a table, opens ready for data entry (Data Entry = Yes), and validates the data in its submit button's macro.
- **Form B** is usually a search, lookup or calculation form. It has no validation and no save routine. It shows values when it opens, takes inputs, and works things out on the form, sometimes with a subform of matching records and totals.

## What the unit specification asks for (relevant parts)

- Learning aim B2, user interface design: designing data entry so that the data entered is as correct as possible, including directed input and calculated fields.
- Learning aim C1, producing a database solution: applying data validation rules; the user interface (navigation, data-entry forms, subforms); automated functions.
- Learning aim C2 and D2, testing: normal, erroneous and extreme test data, recording expected and actual results.
- Learning aim D3, evaluation: strengths and weaknesses of the solution, including how intuitive and easy to use it is and the constraints of the software.

## What the textbook covers (relevant parts, paraphrased)

- **Data entry design:** the aim is to stop wrong data getting in. Methods include validation (for example range checks on dates), verification, input masks and directed input. Directed input means limiting the user to a small set of allowed values, using option buttons for very few choices or drop-down lists for more.
- **Creating forms:** the Form Wizard makes a simple form from a table, which can then be adjusted in Design View.
- **Navigation buttons:** added in Design View with the Command Button Wizard, using the Record Navigation category (for example Go To Next Record and Go To Previous Record). The wizard can also add a button that closes the form.
- **Subforms:** a subform shows related records from another table inside the same form. It's added with the Subform/Subreport control, which starts the SubForm Wizard. Because the tables are related, Access normally works out the link fields between the main form and the subform.

## How the teacher teaches forms (conventions the game must follow)

- Controls are named after their fields. Buttons get descriptive `cmd` names, such as `cmdSubmit` and `cmdClose`. Forms use `frm`, tables `tbl`, queries `qry`, reports `rpt`. A subform control uses `sub`.
- Input forms are bound forms with Data Entry = Yes. Key fields such as the ID are disabled and locked. Date fields often default to `=Date()`. Lookup fields use Combo Boxes that show a name but store the ID.
- **The submit macro pattern** (on the button's On Click event, built in the Macro Builder):
  - `If IsNull([FirstRequiredControl])` → MessageBox with an error that says how to fix it, then GoToControl to that control
  - `Else If` the next check (for example `IsNull([Hours]) Or [Hours]<1 Or [Hours]>4`) → MessageBox, GoToControl
  - … one Else If per check …
  - `Else` → SaveRecord, MessageBox confirming the save, GoToRecord New (which clears the form)
- A common mistake is leaving out GoToRecord New, so the form doesn't clear after saving.
- **Bound-form limitation:** because the form is bound, closing it part-way through entering data still saves the record, even though the macro never ran. The teacher presents this only as something to test for and mention in the evaluation. No fix is taught, and students don't change the tables.
- **Form B techniques taught:** calculated controls (expressions starting with `=`), Combo Box columns, and D functions in the shape `=DFunction("field","table or query","criteria")`, for example a count of records for the customer chosen on the form, with the criteria joined to a form value using `&`.
- Every Access feature is demonstrated before students are asked to use it, so in-game hints should introduce a feature before a level relies on it.
