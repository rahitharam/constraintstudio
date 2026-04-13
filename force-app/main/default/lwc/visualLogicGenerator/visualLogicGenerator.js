import { LightningElement, track, api } from 'lwc';
// import getSceneSettings from "@salesforce/apex/RDraw.CTRL_Renderer.getSceneSettings"
import getProductAttributesForProduct from "@salesforce/apex/UTIL_ConfigHelper.getProductAttributesForProduct";
import getPicklistValuesForPicklistId from "@salesforce/apex/UTIL_ConfigHelper.getPicklistValuesForPicklistId";
import getProductRelatedComponentsFromProduct from "@salesforce/apex/UTIL_ConfigHelper.getProductRelatedComponentsFromProduct";
export default class VisualLogicGenerator extends LightningElement {
    @track generateForAttributes = true;
    @track generateForProductRelatedComponents = true;
    @track selectedPage = { step: 1, name: "PickOptions" };
    @track _recordId = "";
    @api get recordId() {
        return this._recordId;
    }
    set recordId(value) {
        if (value) {
            this._recordId = value;
            this.getAttributesAndOptionsForProduct();
            this.getRelatedProductComponentsForProduct();
            // this.getCurrentSceneSettings();
        }
    }

    //for each attribute, get related AttributePicklist Information
    // Show user the option for which values will create changes
    get title() {
        switch (this.selectedPage.name) {
            case "PickOptions":
                return "Pick Options to create Visual Logic and any applicable Values as interaction Events";
            case "PickValues":
                return "Pick Values to create Visual Logic and any applicable Values as interaction Events";
            case "GenerateLogic":
                return "Generate Logic";
            case "Review":
                return "Review Results of Visual Logic creation"
        }
    }
    steps = [
        { step: 1, name: "PickOptions" },
        { step: 2, name: "PickValues" },
        { step: 3, name: "GenerateLogic" },
        { step: 4, name: "Review" }
    ]

    @track sceneSettings = {};
    get hasSceneSettingsForProduct() {
        let sceneSettings = JSON.parse(JSON.stringify(this.sceneSettings));
        return sceneSettings != null && sceneSettings != {};
    }
    @track errorLoadingSceneSettings = false;
    async getCurrentSceneSettings() {
        if (this.recordId != null && this.recordId != "") {
            getSceneSettings({ recordId: this.recordId }).then(result => {
                debugger;
                if (result && result.serializedSceneSettings) {
                    let serializedSceneSettings = result.serializedSceneSettings;
                    if (serializedSceneSettings != null && serializedSceneSettings != "") {
                        try {
                            this.sceneSettings = JSON.parse(serializedSceneSettings);
                        } catch (error) {
                            this.errorLoadingSceneSettings = true;
                        }
                    }

                }
                else {
                    this.errorLoadingSceneSettings = true;
                }
            }).catch(error => {
                console.error(error);
                this.errorLoadingSceneSettings = true;
            })
        }
    }
    handleNext() {
        let currentstepVal = this.selectedPage.step;
        let nextStep = this.steps.find(step => step.step == currentstepVal + 1);
        this.selectedPage = nextStep;
        this.validateAndFetchBasedOnCurrentStep();
    }
    handleBack() {
        let currentstepVal = this.selectedPage.step;
        let previousStep = this.steps.find(step => step.step == currentstepVal - 1);
        this.selectedPage = previousStep;
    }
    async validateAndFetchBasedOnCurrentStep() {
        let currentStep = this.selectedPage;

        if (currentStep.name == "PickValues") {

            this.getValuesForOptions();
        }
        else if (currentStep.name == "GenerateLogic") {
            await this.generateLogicForSelectedAttributes();
        }
    }
    @track fetchedAttributes = [];
    @track selectedAttributes = [];

    handleAttributeChange(event) {
        const attributeId = event.target.dataset.id;
        const isChecked = event.target.checked;

        if (isChecked) {
            // Add to selectedAttributes if not already present
            if (!this.selectedAttributes.includes(attributeId)) {
                this.selectedAttributes = [...this.selectedAttributes, attributeId];
            }
        } else {
            // Remove from selectedAttributes if present
            this.selectedAttributes = this.selectedAttributes.filter(id => id !== attributeId);
        }
    }
    handleComponentGroupChange(event) {
        const groupId = event.target.dataset.id;
        const isChecked = event.target.checked;

        if (isChecked) {
            // Add to selectedAttributes if not already present
            if (!this.selectedRelatedComponentGroups.includes(groupId)) {
                this.selectedRelatedComponentGroups = [...this.selectedRelatedComponentGroups, groupId];
            }
        } else {
            // Remove from selectedAttributes if present
            this.selectedRelatedComponentGroups = this.selectedRelatedComponentGroups.filter(id => id !== groupId);
        }
    }
    @track fetchedRelatedComponents = [];
    @track fetchedRelatedComponentGroups = [];
    @track selectedRelatedComponentGroups = [];
    getAttributesAndOptionsForProduct() {
        //get all attributes and options for the product
        let productId = this.recordId;
        getProductAttributesForProduct({ "product2Id": productId }).then(result => {
            debugger;
            this.fetchedAttributes = result;

        }).catch(error => {
            debugger;
            console.error(error);
        })
    }
    getRelatedProductComponentsForProduct() {
        let productId = this.recordId;
        getProductRelatedComponentsFromProduct({ productId: productId }).then((result) => {
            debugger;
            this.fetchedRelatedComponents = JSON.parse(JSON.stringify(result));
            let uniqueGroups = [...new Set(this.fetchedRelatedComponents.map(comp => comp.ProductComponentGroup.Name))];
            this.fetchedRelatedComponentGroups = uniqueGroups.map(name => ({
                id: name,
                Name: name,
                selected: false
            }));
        })
    }
    async generateLogicForSelectedAttributes() {
        if (this.selectedAttributes && this.selectedAttributes.length > 0) {
            let attributesWithValues = [];
            let sceneSettings = this.sceneSettings;
            debugger;
            let currentChangeInteractions = JSON.parse(JSON.stringify(sceneSettings.interactions)).filter((itm) => { return itm.type == 'change' })
            // Filter fetchedAttributes to get only the selected ones
            let selectedAttributesData = this.fetchedAttributes.filter(attr =>
                this.selectedAttributes.includes(attr.Id)
            );

            //iterate through the attributes to add, get the picklist 
            let filteredSelectedAttributes = selectedAttributesData.filter((itm) => { return !currentChangeInteractions.find((elem) => { return elem.name == itm.Name }) })
            let attributesToAdd = this.fetchedAttributes.filter((attributeItem) => {
                return filteredSelectedAttributes.find((itm) => { return itm.Name == attributeItem.Name })
            })
            if (attributesToAdd.length > 0) {
                this.logMessage("Found " + attributesToAdd.length + " Items to add to the Visual Logic")
                for (let i = 0; i < attributesToAdd.length; i++) {
                    let attr = attributesToAdd[i];
                    let newChangeInteraction = this.generateInteractionEvent(attr.Name);
                    this.logMessage("Generating Interaction Event for " + attr.Name);
                    //get the picklist values if there is a picklist associated
                    if (attr.PicklistId) {
                        this.logMessage("Attribute " + attr.name + " is a Picklist, fetching the values");
                        let picklistValues = await getPicklistValuesForPicklistId({ "Id": attr.PicklistId });
                        this.logMessage("Found " + picklistValues.length + "Values for the Interaction Event, Generating Action Items with Conditions for these");
                        debugger;
                        for (let index = 0; index < picklistValues.length; index++) {
                            const picklistValue = picklistValues[index];
                            let actionItem = this.generateInteractionEventActionItem(picklistValue.DisplayValue);
                            actionItem.name = picklistValue.Name;
                            let condition = this.generateConditionElement(actionItem.Name)
                            actionItem.condition.and = condition;
                            newChangeInteraction.actions.push(actionItem);
                        }
                    }
                    sceneSettings.interactions.push(newChangeInteraction);

                }
                // save the scene settings

            }
        }
    }


    get selectedAttributeCount() {
        return this.selectedAttributes.length;
    }

    get selectedComponentCount() {
        return this.selectedRelatedComponentGroups.length;
    }
    get attributeSelectAllLabel() {
        return this.selectedAttributes.length > 0 ? 'Select None' : 'Select All';
    }

    get componentSelectAllLabel() {
        return this.selectedRelatedComponentGroups.length > 0 ? 'Select None' : 'Select All';
    }

    handleAttributeChange(event) {
        const attributeId = event.target.dataset.id;
        if (event.target.checked) {
            const attribute = this.fetchedAttributes.find(attr => attr.Id === attributeId);
            this.selectedAttributes = [...this.selectedAttributes, attribute];
        } else {
            this.selectedAttributes = this.selectedAttributes.filter(attr => attr.Id !== attributeId);
        }
    }

    handleComponentGroupChange(event) {
        const groupId = event.target.dataset.id;
        if (event.target.checked) {
            const group = this.fetchedRelatedComponentGroups.find(g => g.id === groupId);
            this.selectedRelatedComponentGroups = [...this.selectedRelatedComponentGroups, group];
        } else {
            this.selectedRelatedComponentGroups = this.selectedRelatedComponentGroups.filter(g => g.id !== groupId);
        }
    }
    isAttributeSelected(attributeId) {
        return this.selectedAttributes.some(attr => attr.Id === attributeId);
    }

    isComponentSelected(groupId) {
        return this.selectedRelatedComponentGroups.some(group => group.id === groupId);
    }
    handleSelectAllAttributes() {
        if (this.selectedAttributes.length > 0) {
            this.selectedAttributes = [];
        } else {
            this.selectedAttributes = [...this.fetchedAttributes];
        }
    }

    handleSelectAllComponents() {
        if (this.selectedRelatedComponentGroups.length > 0) {
            this.selectedRelatedComponentGroups = [];
        } else {
            this.selectedRelatedComponentGroups = [...this.fetchedRelatedComponentGroups];
        }
    }
    async saveSceneSettings() {
        updateSceneSetup({
            recordId: recordId,
            objectName: objectName,
            fieldName: fieldName,
            settings: JSON.stringify(sceneSettings)
        }).then(async (results) => {

        })
    }
    async logMessage(message) {
        if (this.debug) {
            await this.pushNotificationToUser(message);
        } else {
            console.log(message);
        }
    }
    @track debug = true;
    async pushNotificationToUser(message) {
        let notificationsComp = this.template.querySelector('RDraw-local-notifications');
        if (notificationsComp) {
            notificationsComp.addNotification(message);
        }
    }
    handleFetchAttributeChange(event) {
        this.generateForAttributes = event.target.checked;
    }
    handleFetchRelatedComponentChange(event) {
        this.generateForProductRelatedComponents = event.target.checked;
    }
    handleToggleConditions(event) {
        this.generateBothConditions = event.target.checked;
    }
    get previousHidden() {
        return this.selectedPage.step == 1;
    }
    get previousDisabled() {
        return this.selectedPage.step == 1;
    }
    get nextDisabled() {
        return this.selectedPage.step == 3;
    }
    get isTypeSelector() {
        return this.selectedPage.name == "PickOptions"
    }
    get isValuesSelector() {
        return this.selectedPage.name == "PickValues"
    }
    get isGenerateStep() {
        return this.selectedPage.name == "GenerateLogic"
    }
    generateConditionElement(value) {
        return {
            "id": this.generateUniqueId(),
            "resource": "value",
            "operator": "==",
            "value": value ? value : ""
        };
    }
    get fetchedAttributesWithChecked() {
        return this.fetchedAttributes.map(attr => ({
            ...attr,
            checked: this.selectedAttributes.some(selected => selected.Id === attr.Id)
        }));
    }

    get fetchedRelatedComponentGroupsWithChecked() {
        return this.fetchedRelatedComponentGroups.map(group => ({
            ...group,
            checked: this.selectedRelatedComponentGroups.some(selected => selected.id === group.id)
        }));
    }
    generateInteractionEventActionItem(name) {
        return {
            "name": "",
            "id": this.generateUniqueId(),
            "record": {
                "recordId": "",
                "sobject": "",
                "uniqueField": "",
                "uniqueFieldValue": "",
                "name": ""
            },
            "condition": {
                "and": [
                ]
            },
            "steps": [
            ]
        }
    }
    generateInteractionEvent(name) {
        return {
            "actions": [
            ],
            "id": this.generateUniqueId(),
            "name": name,
            "type": "change"
        }
    }
    generateUniqueId() {
        var d = new Date().getTime();
        var d2 = (performance && performance.now && (performance.now() * 1000)) || 0; //Time in microseconds since page-load or 0 if unsupported
        var rcontextId = 'xxyxxy1xxyxx-xxx'.replace(/[xy]/g, function (c) {
            var r = Math.random() * 16;
            if (d > 0) {
                r = (d + r) % 16 | 0;
                d = Math.floor(d / 16);
            } else {
                r = (d2 + r) % 16 | 0;
                d2 = Math.floor(d2 / 16);
            }
            return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
        });
        return rcontextId;
    }
}