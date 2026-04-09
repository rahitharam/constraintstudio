import { LightningElement, api, track } from "lwc";
import { ANNOTATION_SCHEMAS } from "c/cmlConstants";

export default class CmlAnnotationEditor extends LightningElement {
  _handleOutsideClick = (event) => {
    const path = event.composedPath();
    if (!path.includes(this.template.host)) {
      this._annotations = this._annotations.map((ann) =>
        ann._isPicklistOpen
          ? this.enrichAnnotation({ ...ann, _isPicklistOpen: false }, "")
          : ann
      );
    }
  };

  connectedCallback() {
    document.addEventListener("click", this._handleOutsideClick);
  }

  disconnectedCallback() {
    document.removeEventListener("click", this._handleOutsideClick);
  }
  @api title = "Annotations";

  _picklistOptions = {};

  @api
  get picklistOptions() {
    return this._picklistOptions;
  }
  set picklistOptions(value) {
    this._picklistOptions = value || {};
    this._annotations = this._annotations.map((ann) =>
      this.enrichAnnotation(ann)
    );
  }

  @track _annotationType = "type";
  @track _annotations = [];

  _dragSourceKey = null;

  @api
  get annotationType() {
    return this._annotationType;
  }
  set annotationType(value) {
    this._annotationType = value || "type";
  }

  @api
  get annotations() {
    return this._annotations;
  }
  set annotations(value) {
    if (!value || !Array.isArray(value)) {
      this._annotations = [];
      return;
    }
    this._annotations = value.map((ann) => this.enrichAnnotation(ann));
  }

  get schema() {
    return ANNOTATION_SCHEMAS[this._annotationType] || [];
  }

  get hasAnnotations() {
    return this._annotations.length > 0;
  }

  get availableAnnotations() {
    const usedKeys = new Set(this._annotations.map((a) => a.key));
    return this.schema
      .filter((s) => !usedKeys.has(s.key))
      .map((s) => ({ ...s }));
  }

  get hasAvailableAnnotations() {
    return this.availableAnnotations.length > 0;
  }

  getSchemaForKey(key) {
    const schemaDef = this.schema.find((s) => s.key === key);
    return schemaDef || { label: key, valueType: "string" };
  }

  enrichAnnotation(ann, searchTerm) {
    const schema = this.getSchemaForKey(ann.key);
    const isPicklist = schema.valueType === "picklist";
    const allOptions = isPicklist ? this._picklistOptions[ann.key] || [] : [];
    const search =
      searchTerm !== undefined ? searchTerm : ann._searchTerm || "";
    const filtered = search
      ? allOptions.filter((o) =>
          o.label.toLowerCase().includes(search.toLowerCase())
        )
      : allOptions;
    const isOpen = ann._isPicklistOpen || false;
    return {
      ...ann,
      label: schema.label,
      valueType: schema.valueType,
      helpText: schema.helpText || "",
      isBoolean: schema.valueType === "boolean",
      isInteger: schema.valueType === "integer",
      isString: schema.valueType === "string",
      isDate: schema.valueType === "date",
      isPicklist,
      picklistValues: allOptions,
      filteredPicklistValues: filtered.map((o) => ({
        ...o,
        cssClass: "picklist-option" + (o.value === ann.value ? " selected" : "")
      })),
      hasFilteredOptions: filtered.length > 0,
      isPicklistOpen: isOpen,
      triggerLabel: ann.value || "Select a value...",
      triggerLabelCssClass: ann.value
        ? "picklist-trigger-label"
        : "picklist-trigger-placeholder",
      triggerCssClass: "picklist-trigger" + (isOpen ? " open" : ""),
      _searchTerm: search,
      checkedValue: ann.value === "true" || ann.value === true
    };
  }

  handleMenuSelect(event) {
    const key = event.detail.value;
    const schemaDef = this.getSchemaForKey(key);
    const defaultValue = schemaDef.valueType === "boolean" ? "false" : "";

    this._annotations = [
      ...this._annotations,
      this.enrichAnnotation({ key, value: defaultValue })
    ];
    this.fireChange();
  }

  handleValueChange(event) {
    const key = event.currentTarget.dataset.key;
    const schemaDef = this.getSchemaForKey(key);
    let newValue;

    if (schemaDef.valueType === "boolean") {
      newValue = event.target.checked ? "true" : "false";
    } else {
      newValue = event.target.value;
    }

    this._annotations = this._annotations.map((ann) =>
      ann.key === key ? this.enrichAnnotation({ ...ann, value: newValue }) : ann
    );
    this.fireChange();
  }

  handlePicklistToggle(event) {
    event.stopPropagation();
    const key = event.currentTarget.dataset.key;
    const current = this._annotations.find((a) => a.key === key);
    const opening = !(current && current._isPicklistOpen);
    this._annotations = this._annotations.map((ann) => {
      if (ann.key !== key)
        return this.enrichAnnotation({ ...ann, _isPicklistOpen: false }, "");
      return this.enrichAnnotation({ ...ann, _isPicklistOpen: opening }, "");
    });
    if (opening) {
      // eslint-disable-next-line @lwc/lwc/no-async-operation
      setTimeout(() => {
        const input = this.template.querySelector(".picklist-search-input");
        if (input) input.focus();
      }, 0);
    }
  }

  handlePicklistSearch(event) {
    const key = event.currentTarget.dataset.key;
    const search = event.target.value;
    this._annotations = this._annotations.map((ann) =>
      ann.key === key ? this.enrichAnnotation({ ...ann }, search) : ann
    );
  }

  handlePicklistKeydown(event) {
    if (event.key === "Escape") {
      const key = event.currentTarget.dataset.key;
      this._annotations = this._annotations.map((ann) =>
        ann.key === key
          ? this.enrichAnnotation({ ...ann, _isPicklistOpen: false }, "")
          : ann
      );
    }
  }

  handlePicklistSelect(event) {
    const key = event.currentTarget.dataset.key;
    const value = event.currentTarget.dataset.value;
    this._annotations = this._annotations.map((ann) =>
      ann.key === key
        ? this.enrichAnnotation({ ...ann, value, _isPicklistOpen: false }, "")
        : ann
    );
    this.fireChange();
  }

  handleDelete(event) {
    const key = event.currentTarget.dataset.key;
    this._annotations = this._annotations.filter((ann) => ann.key !== key);
    this.fireChange();
  }

  handleDragStart(event) {
    this._dragSourceKey = event.currentTarget.dataset.key;
    event.currentTarget.classList.add("dragging");
    event.dataTransfer.effectAllowed = "move";
  }

  handleDragOver(event) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const target = event.currentTarget;
    const targetKey = target.dataset.key;
    if (targetKey === this._dragSourceKey) return;

    const after = event.offsetY > target.offsetHeight / 2;
    this.template.querySelectorAll(".annotation-item").forEach((el) => {
      el.classList.remove("drop-before", "drop-after");
    });
    target.classList.add(after ? "drop-after" : "drop-before");
  }

  handleDrop(event) {
    event.preventDefault();
    const target = event.currentTarget;
    const targetKey = target.dataset.key;
    if (!this._dragSourceKey || targetKey === this._dragSourceKey) return;

    const insertAfter = target.classList.contains("drop-after");
    const sourceIndex = this._annotations.findIndex(
      (a) => a.key === this._dragSourceKey
    );
    let targetIndex = this._annotations.findIndex((a) => a.key === targetKey);
    if (sourceIndex === -1 || targetIndex === -1) return;

    const updated = [...this._annotations];
    const [moved] = updated.splice(sourceIndex, 1);
    // Recalculate targetIndex after splice
    targetIndex = updated.findIndex((a) => a.key === targetKey);
    updated.splice(insertAfter ? targetIndex + 1 : targetIndex, 0, moved);
    this._annotations = updated;
    this.fireChange();
  }

  handleDragEnd() {
    this._dragSourceKey = null;
    this.template.querySelectorAll(".annotation-item").forEach((el) => {
      el.classList.remove("dragging", "drop-before", "drop-after");
    });
  }

  fireChange() {
    const annotations = this._annotations.map(({ key, value }) => ({
      key,
      value
    }));
    this.dispatchEvent(
      new CustomEvent("annotationchange", { detail: { annotations } })
    );
  }
}
