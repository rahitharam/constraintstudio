import { LightningElement, api } from 'lwc';
import getQuoteLines from '@salesforce/apex/BomExplorerController.getQuoteLinesByQuote';
import getDynamicFields from '@salesforce/apex/BomExplorerController.getDynamicFields';

const DEFAULT_FIELDS = [
  'ParentQuoteLineItemId',
  'Product2.Name',
];
const DEFAULT_COLUMNS = [
  { label: 'Name', fieldName: 'name', initialWidth: 400 }
];
const ITEM_TYPE_COLUMN = { label: 'Item Type', fieldName: 'itemType' };

export default class BomExplorer extends LightningElement {
  @api recordId;
  @api itemTypesStr;
  @api fieldSetName;

  quoteLines = [];
  rowData = [];
  columns = [...DEFAULT_COLUMNS];
  currentExpanded = [];
  columnsLoaded = false;

  itemTypes = []; // { label: string, field: string };
  selectedItemType;

  get itemTypesButtons() {
    return this.itemTypes.map(itemType => ({
      itemType,
      variant: itemType.field === this.selectedItemType?.field ? 'brand' : 'brand-outline'
    }));
  }

  initData() {
    const itemTypesArray = this.itemTypesStr?.split(',') ?? [];
    this.itemTypes = itemTypesArray.map(it => ({
      field: it,
      label: this.getItemTypeLabel(it)
    }))
    this.selectedItemType = this.itemTypes[0];

    getDynamicFields({ fieldSetName: this.fieldSetName })
      .then(fieldsStr => {
        const fields = JSON.parse(fieldsStr);
        const dynamicColumns = fields.map(field => ({
          fieldName: field.fieldPath,
          label: field.label,
          type: this.getColumnType(field.type),
        }));
        
        this.columns = [...DEFAULT_COLUMNS, ...(this.itemTypes.length > 0 ? [ITEM_TYPE_COLUMN] : []), ...dynamicColumns];
        this.columnsLoaded = true;

        return getQuoteLines({
          quoteId: this.recordId,
          fields: [...DEFAULT_FIELDS, ...this.itemTypes.map(it => it.field), ...dynamicColumns.map(c => c.fieldName)],
        });
      })
      .then(quoteLines => {
        this.quoteLines = quoteLines;
        this.currentExpanded = quoteLines.map(ql => ql.Id);
        this.updateRowData();
      });
  }

  connectedCallback() {
    this.initData();
  }

  updateRowData() {
    this.rowData = this.toRowData(this.quoteLines);
  }

  toRowData(data, parentId) {
    return data.reduce((acc, item) => {
      if (parentId !== item.ParentQuoteLineItemId) {
        return acc;
      }

      const row = {
        ...item,
        name: item.Product2.Name,
        itemType: this.getItemTypeByItem(item)
      };

      const children = this.toRowData(data, item.Id);
      if (children.length) {
        row._children = children;
      }

      if (this.isVisibleRowNode(item) || children.length) {
        acc.push(row);
      }

      return acc;
    }, []);
  }

  isVisibleRowNode(item) {
    if (!this.selectedItemType) {
      // No item types are present. Show all rows.
      return true;
    }

    return this.getDescendantProp(item, this.selectedItemType?.field) === true;
  }

  getItemTypeByItem(item) {
    if (this.isVisibleRowNode(item)) {
      return this.selectedItemType?.label;
    }

    return this.itemTypes.find(it => this.getDescendantProp(item, it.field) === true)?.label;
  }

  itemTypeSwitchHandler(event) {
    const field = event.currentTarget.dataset.field;
    const selectedItemType = this.itemTypes.find(it => it.field === field);
    if (!selectedItemType) {
      return;
    }

    this.selectedItemType = selectedItemType;
    this.updateRowData();
  }

  getColumnType(fieldType) {
    switch (fieldType) {
      case 'double':
      case 'integer':
      case 'long':
      case 'percent':
        return 'number';
      case 'currency':
        return 'currency';
      default:
        return 'string';
    }
  }

  getItemTypeLabel(fieldName) {
    const nestedParts = fieldName.split('.');
    const nestedFieldName = nestedParts[nestedParts.length - 1];
    const parts = nestedFieldName.split('__');
    return parts.length > 2 ? parts[1] : parts[0];
  }

  getDescendantProp(obj, desc) {
    var arr = desc.split(".");
    while(arr.length && (obj = obj[arr.shift()]));
    return obj;
  }
}