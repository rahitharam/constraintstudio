import { LightningElement, api, track } from 'lwc';

export default class HierarchicalDropdown extends LightningElement {
    @api tree = [];
    @api selectedValue = null; // { lhs, lhsPath, dataType, domain }
    @api placeholder = 'Select element...';
    @api label = 'Element';

    @track currentLevel = [];
    @track breadcrumb = [];
    @track isOpen = false;
    @track navigationStack = [];
    @track searchTerm = '';

    _clickOutsideHandler;
    _localTree = []; // deep-cloned copy of tree, free of LWC proxy
    _skipNextOutsideClick = false; // prevents close after drill re-render detaches event.target

    /**
     * Manual recursive clone that reads each property individually through the
     * LWC membrane proxy. More robust than JSON.parse(JSON.stringify()) which
     * can silently produce empty objects on deeply proxied data.
     */
    _deepCloneNode(node) {
        if (!node) return null;
        const cloned = {
            id: node.id,
            label: node.label,
            badge: node.badge || '',
            badgeClass: node.badge ? `dd-badge ${node.badge}` : '',
            badge2: node.badge2 || '',
            badge2Class: node.badge2 ? `dd-badge ${node.badge2}` : '',
            category: node.category || '',
            isDrillable: !!node.isDrillable,
            children: [],
            value: null
        };
        if (node.value) {
            cloned.value = {
                lhs: node.value.lhs || '',
                lhsPath: node.value.lhsPath || null,
                dataType: node.value.dataType || '',
                domain: node.value.domain ? [...node.value.domain] : []
            };
        }
        if (node.children && node.children.length > 0) {
            cloned.children = node.children.map(child => this._deepCloneNode(child));
        }
        return cloned;
    }

    _deepCloneTree(treeNodes) {
        if (!treeNodes || !treeNodes.length) return [];
        const result = [];
        for (let i = 0; i < treeNodes.length; i++) {
            result.push(this._deepCloneNode(treeNodes[i]));
        }
        return result;
    }

    connectedCallback() {
        this._clickOutsideHandler = this._handleClickOutside.bind(this);
    }

    disconnectedCallback() {
        this._removeClickOutside();
    }

    get displayLabel() {
        if (!this.selectedValue) return '';
        const parts = [];
        if (this.selectedValue.lhsPath) {
            parts.push(this.selectedValue.lhsPath);
        }
        if (this.selectedValue.lhs) {
            parts.push(this.selectedValue.lhs);
        }
        return parts.join('.') || '';
    }

    get hasSelection() {
        return !!this.displayLabel;
    }

    get showBackButton() {
        return this.navigationStack.length > 0;
    }

    get groupedItems() {
        const term = (this.searchTerm || '').toLowerCase();
        // Filter: match against label, or if drillable, match recursively against children
        const filtered = term
            ? this.currentLevel.filter(item => this._matchesSearch(item, term))
            : this.currentLevel;

        const groups = new Map();
        for (const item of filtered) {
            const cat = item.category || '';
            if (!groups.has(cat)) {
                groups.set(cat, []);
            }
            groups.get(cat).push(item);
        }
        const result = [];
        for (const [category, items] of groups) {
            result.push({ category, items, _key: `grp-${category || 'root'}` });
        }
        return result;
    }

    _matchesSearch(item, term) {
        if (item.label && item.label.toLowerCase().includes(term)) return true;
        if (item.badge && item.badge.toLowerCase().includes(term)) return true;
        // Recurse into children so parent groups show if a child matches
        if (item.children && item.children.length > 0) {
            return item.children.some(child => this._matchesSearch(child, term));
        }
        return false;
    }

    handleSearchInput(event) {
        this.searchTerm = event.target.value;
    }

    handleSearchClick(event) {
        event.stopPropagation();
    }

    handleSearchClear(event) {
        event.stopPropagation();
        this.searchTerm = '';
    }

    get dropdownClass() {
        return this.isOpen ? 'dropdown-container slds-is-open' : 'dropdown-container';
    }

    handleToggle(event) {
        event.stopPropagation();
        if (this.isOpen) {
            this._close();
        } else {
            this._open();
        }
    }

    _open() {
        const raw = this.tree || [];
        this._localTree = this._deepCloneTree(raw);
        this.isOpen = true;
        this.currentLevel = this._localTree;
        this.breadcrumb = [];
        this.navigationStack = [];
        this.searchTerm = '';
        this._positionDropdown();
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        setTimeout(() => {
            document.addEventListener('click', this._clickOutsideHandler);
        }, 0);
    }

    _positionDropdown() {
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        requestAnimationFrame(() => {
            const trigger = this.template.querySelector('.dropdown-trigger');
            const menu = this.template.querySelector('.dropdown-menu');
            if (!trigger || !menu) return;
            const rect = trigger.getBoundingClientRect();
            menu.style.left = `${rect.left}px`;
            menu.style.width = `${rect.width}px`;
            // Check if there's enough room below; if not, open above
            const spaceBelow = window.innerHeight - rect.bottom;
            if (spaceBelow < 200 && rect.top > spaceBelow) {
                menu.style.bottom = `${window.innerHeight - rect.top + 2}px`;
                menu.style.top = 'auto';
            } else {
                menu.style.top = `${rect.bottom + 2}px`;
                menu.style.bottom = 'auto';
            }
        });
    }

    _close() {
        this.isOpen = false;
        this._removeClickOutside();
    }

    _removeClickOutside() {
        document.removeEventListener('click', this._clickOutsideHandler);
    }

    _handleClickOutside(event) {
        // After a drill-in, LWC re-renders and detaches the old event.target
        // from the DOM, making contains() return false even though the click
        // was inside the dropdown. Skip the check once after each drill.
        if (this._skipNextOutsideClick) {
            this._skipNextOutsideClick = false;
            return;
        }
        const el = this.template.querySelector('.dropdown-container');
        if (el && !el.contains(event.target)) {
            this._close();
        }
    }

    handleBack() {
        if (this.navigationStack.length > 0) {
            this._skipNextOutsideClick = true;
            this.currentLevel = this.navigationStack.pop();
            this.breadcrumb = [...this.breadcrumb];
            this.breadcrumb.pop();
            this.searchTerm = '';
        }
    }

    handleItemClick(event) {
        const itemId = event.currentTarget.dataset.id;
        const item = this._findItemById(this.currentLevel, itemId);
        console.log('[HierarchicalDropdown.handleItemClick] itemId:', itemId, 'found:', !!item);
        if (!item) return;

        console.log('[HierarchicalDropdown.handleItemClick] item:', item.label,
            'isDrillable:', item.isDrillable,
            'children:', item.children?.length,
            'value:', item.value ? 'yes' : 'no'
        );

        if (item.isDrillable && item.children && item.children.length > 0) {
            // Flag to prevent click-outside from closing dropdown after
            // LWC re-render detaches the clicked element from the DOM
            this._skipNextOutsideClick = true;
            this.navigationStack = [...this.navigationStack, this.currentLevel];
            this.breadcrumb = [...this.breadcrumb, { label: item.label, nodeId: item.id }];
            this.currentLevel = item.children;
            this.searchTerm = '';
            console.log('[HierarchicalDropdown.handleItemClick] Drilled into:', item.label,
                'new level items:', this.currentLevel.map(c => `${c.label}(${c.isDrillable})`));
        } else if (item.isDrillable && (!item.children || item.children.length === 0)) {
            console.warn('[HierarchicalDropdown.handleItemClick] Drillable but EMPTY children for:', item.label);
        } else if (!item.isDrillable && item.value) {
            this.dispatchEvent(new CustomEvent('select', {
                detail: { ...item.value }
            }));
            this._close();
        }
    }

    handleClear(event) {
        event.stopPropagation();
        this.dispatchEvent(new CustomEvent('select', {
            detail: { lhs: '', lhsPath: null, dataType: '', domain: [] }
        }));
    }

    _findItemById(items, id) {
        for (const item of items) {
            if (item.id === id) return item;
        }
        return null;
    }
}
